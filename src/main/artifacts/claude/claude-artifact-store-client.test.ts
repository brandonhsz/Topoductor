import { describe, expect, it, vi } from 'vitest'
import {
  ClaudeArtifactStoreClient,
  resolveClaudeArtifactStoreUrl
} from './claude-artifact-store-client'

const BASE = 'https://artifacts.example.test'

function client(
  fetchImpl: typeof fetch,
  overrides: { url?: string | null; token?: string | null } = {}
): ClaudeArtifactStoreClient {
  return new ClaudeArtifactStoreClient({
    resolveUrl: () => (overrides.url === undefined ? BASE : overrides.url),
    resolveToken: () => (overrides.token === undefined ? 'relay-jwt' : overrides.token),
    fetch: fetchImpl
  })
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('resolveClaudeArtifactStoreUrl', () => {
  it('prefers the env override and keeps only the origin', () => {
    expect(
      resolveClaudeArtifactStoreUrl(
        { TOPO_CLAUDE_ARTIFACT_STORE_URL: ' https://env.example.test ' },
        true,
        'https://build.example.test'
      )
    ).toBe('https://env.example.test')
    expect(resolveClaudeArtifactStoreUrl({}, true, 'https://build.example.test/')).toBe(
      'https://build.example.test'
    )
  })

  it('returns null when nothing is configured or the URL is unsafe', () => {
    expect(resolveClaudeArtifactStoreUrl({}, true, null)).toBeNull()
    expect(
      resolveClaudeArtifactStoreUrl(
        { TOPO_CLAUDE_ARTIFACT_STORE_URL: 'http://store.example.test' },
        false,
        null
      )
    ).toBeNull()
    expect(
      resolveClaudeArtifactStoreUrl(
        { TOPO_CLAUDE_ARTIFACT_STORE_URL: 'https://user:pw@store.example.test' },
        false,
        null
      )
    ).toBeNull()
    expect(resolveClaudeArtifactStoreUrl({}, false, 'not a url')).toBeNull()
  })

  it('allows loopback HTTP only in unpackaged builds', () => {
    const env = { TOPO_CLAUDE_ARTIFACT_STORE_URL: 'http://127.0.0.1:8787' }
    expect(resolveClaudeArtifactStoreUrl(env, false, null)).toBe('http://127.0.0.1:8787')
    expect(resolveClaudeArtifactStoreUrl(env, true, null)).toBeNull()
  })
})

describe('ClaudeArtifactStoreClient', () => {
  it('reports store-unavailable without a URL or token and never calls the network', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const noUrl = client(fetchImpl, { url: null })
    const noToken = client(fetchImpl, { token: null })

    expect(noUrl.isConfigured()).toBe(false)
    await expect(noUrl.view('artifact-0001', 'v1', 'index.html')).resolves.toEqual({
      ok: false,
      reason: 'store-unavailable',
      retryable: false
    })
    await expect(
      noToken.putFile('artifact-0001', 'v1', 'index.html', new Uint8Array([1]), 'text/html')
    ).resolves.toEqual({ ok: false, reason: 'store-unavailable', retryable: true })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('PUTs raw bytes with the content type, bearer token and encoded path segments', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json(201, { path: 'a b/c.css', byteSize: 3 }))
    const result = await client(fetchImpl).putFile(
      'artifact-0001',
      'v.1',
      'a b/c.css',
      new Uint8Array([1, 2, 3]),
      'text/css; charset=utf-8'
    )

    expect(result).toEqual({ ok: true, value: undefined })
    const [url, init] = fetchImpl.mock.calls[0]!
    expect(url).toBe(`${BASE}/v1/claude-artifacts/artifact-0001/versions/v.1/files/a%20b/c.css`)
    expect(init?.method).toBe('PUT')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer relay-jwt')
    expect(new Headers(init?.headers).get('content-type')).toBe('text/css; charset=utf-8')
    expect(init?.body).toBeInstanceOf(Uint8Array)
  })

  it('posts inherit and view requests and reads their answers', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) =>
      String(input).endsWith('/inherit')
        ? json(200, { copied: ['app.css'] })
        : json(200, { contentUrl: `${BASE}/v/tok/index.html`, expiresAt: 1_700_000_000_000 })
    )
    const store = client(fetchImpl)

    await expect(store.inherit('artifact-0001', 'v2', 'v1')).resolves.toEqual({
      ok: true,
      value: ['app.css']
    })
    await expect(store.view('artifact-0001', 'v2', 'index.html')).resolves.toEqual({
      ok: true,
      value: {
        contentUrl: `${BASE}/v/tok/index.html`,
        expiresAt: new Date(1_700_000_000_000).toISOString()
      }
    })
    const [inheritUrl, inheritInit] = fetchImpl.mock.calls[0]!
    expect(inheritUrl).toBe(`${BASE}/v1/claude-artifacts/artifact-0001/versions/v2/inherit`)
    expect(JSON.parse(String(inheritInit?.body))).toEqual({ fromVersionId: 'v1' })
    expect(JSON.parse(String(fetchImpl.mock.calls[1]![1]?.body))).toEqual({
      entryPath: 'index.html'
    })
  })

  it('refuses a view URL from another origin', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      json(200, { contentUrl: 'https://evil.example.test/v/tok/index.html', expiresAt: 1 })
    )
    await expect(client(fetchImpl).view('artifact-0001', 'v1', 'index.html')).resolves.toEqual({
      ok: false,
      reason: 'rejected',
      retryable: false
    })
  })

  it('classifies failures as retryable or final', async () => {
    const answers = [
      new Response(null, { status: 404 }),
      new Response(null, { status: 413 }),
      new Response(null, { status: 503 }),
      new Response(null, { status: 401 })
    ]
    const fetchImpl = vi.fn<typeof fetch>(async () => answers.shift()!)
    const store = client(fetchImpl)

    await expect(store.view('artifact-0001', 'v1', 'index.html')).resolves.toMatchObject({
      reason: 'not-found',
      retryable: false
    })
    await expect(
      store.putFile('artifact-0001', 'v1', 'index.html', new Uint8Array([1]), 'text/html')
    ).resolves.toMatchObject({ reason: 'too-large', retryable: false })
    await expect(store.deleteVersion('artifact-0001', 'v1')).resolves.toMatchObject({
      reason: 'failed',
      retryable: true
    })
    await expect(store.deleteArtifact('artifact-0001')).resolves.toMatchObject({
      reason: 'failed',
      retryable: true
    })
    fetchImpl.mockRejectedValueOnce(new Error('offline'))
    await expect(store.deleteArtifact('artifact-0001')).resolves.toMatchObject({
      reason: 'failed',
      retryable: true
    })
  })

  it('sends deletes for a version and a whole artifact', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }))
    const store = client(fetchImpl)

    await expect(store.deleteVersion('artifact-0001', 'v1')).resolves.toEqual({
      ok: true,
      value: undefined
    })
    await expect(store.deleteArtifact('artifact-0001')).resolves.toEqual({
      ok: true,
      value: undefined
    })
    expect(fetchImpl.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      [`${BASE}/v1/claude-artifacts/artifact-0001/versions/v1`, 'DELETE'],
      [`${BASE}/v1/claude-artifacts/artifact-0001`, 'DELETE']
    ])
  })

  it('rejects ids and paths the Worker would refuse before sending them', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const store = client(fetchImpl)

    await expect(
      store.putFile('artifact-0001', 'v1', '../x.html', new Uint8Array([1]), 'text/html')
    ).resolves.toMatchObject({ reason: 'rejected', retryable: false })
    await expect(store.deleteArtifact('short')).resolves.toMatchObject({ reason: 'rejected' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
