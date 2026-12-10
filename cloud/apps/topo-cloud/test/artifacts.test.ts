import { describe, expect, it } from 'vitest'
import { CLOUD_ORIGIN, cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'
import { desktopPkce, exchangeCode, signUpThroughDesktop, TestBrowser } from './browser-session'

freshCloudDatabasePerTest()

async function signedIn(email = 'ana@example.test'): Promise<string> {
  const pkce = desktopPkce()
  const code = await signUpThroughDesktop(new TestBrowser(), pkce, email)
  return String((await exchangeCode(code, pkce)).json.accessToken)
}

function call(token: string, path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
  return cloudFetch(`${CLOUD_ORIGIN}/v1/artifacts${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...init.headers
    }
  })
}

const markdown = { content: '# Hello\n\n<script>x()</script>', contentType: 'text/markdown', fileName: 'notes.md', title: 'Notes' }

describe('/v1/artifacts', () => {
  it('creates, replays, lists, updates, serves and deletes a shared file', async () => {
    const token = await signedIn()
    const created = await call(token, '', {
      method: 'POST',
      headers: { 'idempotency-key': 'k1' },
      body: JSON.stringify(markdown)
    })
    expect(created.status).toBe(201)
    const item = (await created.json()) as {
      artifact: { slug: string; sourceContentType: string; byteSize: number }
      shareUrl: string
      editToken: string
    }
    expect(item.shareUrl).toBe(`${CLOUD_ORIGIN}/a/${item.artifact.slug}`)
    expect(item.artifact.sourceContentType).toBe('text/markdown')

    const replay = await call(token, '', {
      method: 'POST',
      headers: { 'idempotency-key': 'k1' },
      body: JSON.stringify(markdown)
    })
    expect(((await replay.json()) as typeof item).editToken).toBe(item.editToken)

    const page = await cloudFetch(item.shareUrl)
    expect(page.headers.get('content-security-policy')).toContain('sandbox')
    expect(await page.text()).toContain('<h1>Hello</h1>')

    const listed = (await (await call(token, '')).json()) as { artifacts: unknown[] }
    expect(listed.artifacts).toHaveLength(1)

    const noToken = await call(token, `/${item.artifact.slug}`, {
      method: 'PUT',
      body: JSON.stringify({ ...markdown, content: 'changed' })
    })
    expect(noToken.status).toBe(403)
    const updated = await call(token, `/${item.artifact.slug}`, {
      method: 'PUT',
      headers: { 'x-topo-edit-token': item.editToken },
      body: JSON.stringify({ content: '<p>v2</p>', contentType: 'text/html', fileName: 'a.html' })
    })
    expect(updated.status).toBe(200)
    expect(await (await cloudFetch(item.shareUrl)).text()).toBe('<p>v2</p>')

    const other = await signedIn('bo@example.test')
    const foreign = await call(other, `/${item.artifact.slug}`, { method: 'DELETE' })
    expect(foreign.status).toBe(404)
    expect(await foreign.json()).toMatchObject({ code: 'artifact_not_found' })

    expect((await call(token, `/${item.artifact.slug}`, { method: 'DELETE' })).status).toBe(204)
    expect((await cloudFetch(item.shareUrl)).status).toBe(404)
    const gone = await call(token, `/${item.artifact.slug}`, { method: 'DELETE' })
    expect(await gone.json()).toMatchObject({ code: 'artifact_not_found' })
  })

  it('requires a desktop session', async () => {
    expect((await call('nope', '')).status).toBe(401)
  })
})
