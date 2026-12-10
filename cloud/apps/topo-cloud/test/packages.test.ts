import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { CLOUD_ORIGIN, cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'
import { desktopPkce, exchangeCode, signUpThroughDesktop, TestBrowser } from './browser-session'

freshCloudDatabasePerTest()

const DIGEST = 'a'.repeat(64)

function tarEntry(path: string, body: Buffer): Buffer {
  const header = Buffer.alloc(512)
  header.write(path, 0, 'utf8')
  header.write('0000644\0', 100)
  header.write('0000000\0', 108)
  header.write('0000000\0', 116)
  header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124)
  header.write('00000000000\0', 136)
  header.write('        ', 148)
  header.write('0', 156)
  header.write('ustar\0', 257)
  header.write('00', 263)
  const sum = header.reduce((total, byte) => total + byte, 0)
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
  const padding = Buffer.alloc((512 - (body.length % 512)) % 512)
  return Buffer.concat([header, body, padding])
}

function archive(entries: [string, unknown][]): Buffer {
  return gzipSync(
    Buffer.concat([
      ...entries.map(([path, value]) =>
        tarEntry(path, Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)))
      ),
      Buffer.alloc(1024)
    ])
  )
}

function skillArchive(packageId: string, versionId: string): Buffer {
  return archive([
    [
      'manifest.json',
      {
        schemaVersion: 1,
        packageId,
        versionId,
        name: 'deploy-helper',
        description: 'Deploys things',
        createdAt: '2026-12-10T00:00:00.000Z',
        files: [{ path: 'SKILL.md' }],
        packageDigest: DIGEST
      }
    ],
    ['skill/SKILL.md', '# Deploy helper\n']
  ])
}

function botArchive(packageId: string, versionId: string): Buffer {
  return archive([
    ['dev.topo.bot-sharing/bot.json', '{}'],
    [
      'dev.topo.bot-sharing/manifest.json',
      {
        schemaVersion: 1,
        kind: 'bot',
        packageId,
        versionId,
        name: `bot-${packageId}`,
        displayName: 'Reviewer',
        description: 'Reviews PRs',
        createdAt: '2026-12-10T00:00:00.000Z',
        files: [{}, {}],
        botDigest: DIGEST
      }
    ]
  ])
}

async function signedIn(email = 'ana@example.test'): Promise<string> {
  const pkce = desktopPkce()
  const code = await signUpThroughDesktop(new TestBrowser(), pkce, email)
  return String((await exchangeCode(code, pkce)).json.accessToken)
}

async function call(token: string | null, path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) {
  const response = await cloudFetch(`${CLOUD_ORIGIN}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  })
  const text = await response.text()
  return {
    status: response.status,
    // oxlint-disable-next-line typescript/no-explicit-any -- SAFETY: each test reads the fields of the route it calls.
    json: text ? (JSON.parse(text) as Record<string, any>) : null
  }
}

/** What skill-cloud-direct-upload and the finalize call do. */
async function publish(token: string, bytes: Buffer, idempotencyKey = 'k') {
  const sha = createHash('sha256').update(bytes).digest('hex')
  const created = await call(token, '/v1/skill-packages/uploads', 'POST', {
    expectedArchiveSha256: sha,
    expectedCompressedBytes: bytes.length
  }, { 'idempotency-key': idempotencyKey })
  expect(created.status).toBe(200)
  const { id, policy } = created.json!.upload
  const form = new FormData()
  for (const [name, value] of Object.entries(policy.fields as Record<string, string>)) {
    form.append(name, value)
  }
  form.append('file', new Blob([new Uint8Array(bytes)], { type: 'application/vnd.topo.skill+tar+gzip' }), 'package.tar.gz')
  const uploaded = await cloudFetch(policy.url, { method: 'POST', body: form })
  expect(uploaded.status).toBe(204)
  return call(token, `/v1/skill-packages/uploads/${id}/finalize`, 'POST', { releaseNotes: 'first' })
}

async function download(url: string) {
  const response = await cloudFetch(url)
  return { status: response.status, type: response.headers.get('content-type'), bytes: Buffer.from(await response.arrayBuffer()) }
}

describe('skill packages', () => {
  it('publishes, shares, resolves signed out and downloads a skill', async () => {
    const token = await signedIn()
    const bytes = skillArchive('pkg1', 'v1')
    const finalized = await publish(token, bytes)
    expect(finalized.status).toBe(200)
    expect(finalized.json!.version).toMatchObject({
      packageId: 'pkg1',
      versionId: 'v1',
      name: 'deploy-helper',
      packageDigest: DIGEST,
      compressedBytes: bytes.length,
      releaseNotes: 'first'
    })

    expect((await call(token, '/v1/skill-packages/by-name/deploy-helper')).json).toEqual({ package: { id: 'pkg1' } })
    const missing = await call(token, '/v1/skill-packages/by-name/other')
    expect(missing.status).toBe(404)
    expect(missing.json!.code).toBe('skill_package_not_found')

    const shared = await call(token, '/v1/skill-packages/pkg1/shares', 'POST', {}, { 'idempotency-key': 's1' })
    expect(shared.json!.share.url).toBe(`${CLOUD_ORIGIN}/skills/share/${shared.json!.share.id}`)
    const shareId = shared.json!.share.id
    expect((await call(token, '/v1/skill-packages/pkg1/shares', 'POST', {}, { 'idempotency-key': 's1' })).json!.share.id).toBe(shareId)

    const resolved = await call(null, `/v1/skill-shares/${shareId}`)
    expect(resolved.json!.share.version.versionId).toBe('v1')
    const granted = await call(null, `/v1/skill-shares/${shareId}/download-grants`, 'POST', { installTarget: 'local' })
    const downloaded = await download(granted.json!.grant.url)
    expect(downloaded.type).toBe('application/vnd.topo.skill+tar+gzip')
    expect(downloaded.bytes.equals(bytes)).toBe(true)

    expect((await cloudFetch(`${CLOUD_ORIGIN}/skills/share/${shareId}`)).status).toBe(200)
    const listed = await call(token, '/v1/skill-shares')
    expect(listed.json!.shares).toHaveLength(1)
    const details = await call(token, '/v1/skill-packages/pkg1')
    expect(details.json!.package).toMatchObject({ id: 'pkg1', canManage: true })
    expect(details.json!.package.versions).toHaveLength(1)

    expect((await call(token, `/v1/skill-shares/${shareId}`, 'DELETE')).status).toBe(204)
    expect((await call(null, `/v1/skill-shares/${shareId}`)).status).toBe(404)
    expect((await call(token, '/v1/skill-packages/pkg1', 'DELETE')).status).toBe(204)
    expect((await download(granted.json!.grant.url)).status).toBe(404)
  })

  it("refuses an upload whose bytes don't match, and another account's package", async () => {
    const token = await signedIn()
    expect((await publish(token, skillArchive('pkg2', 'v1'))).status).toBe(200)
    const other = await signedIn('bo@example.test')
    const stolen = await publish(other, skillArchive('pkg2', 'v2'), 'k2')
    expect(stolen.status).toBe(403)
    expect((await call(other, '/v1/skill-packages/pkg2')).status).toBe(404)

    const bytes = skillArchive('pkg3', 'v1')
    const created = await call(token, '/v1/skill-packages/uploads', 'POST', {
      expectedArchiveSha256: 'b'.repeat(64),
      expectedCompressedBytes: bytes.length
    })
    const form = new FormData()
    form.append('token', created.json!.upload.policy.fields.token)
    form.append('file', new Blob([new Uint8Array(bytes)]))
    expect((await cloudFetch(created.json!.upload.policy.url, { method: 'POST', body: form })).status).toBe(400)
    const tooBig = await call(token, '/v1/skill-packages/uploads', 'POST', {
      expectedArchiveSha256: 'b'.repeat(64),
      expectedCompressedBytes: 5 * 1024 * 1024
    })
    expect(tooBig.json!.code).toBe('skill_package_compressed_size_limit')
  })
})

describe('bot packages', () => {
  it('keeps one canonical link, repoints it and serves the pinned version', async () => {
    const token = await signedIn()
    const first = await publish(token, botArchive('bot1', 'v1'))
    expect(first.json!.version).toMatchObject({ name: 'bot-bot1', manifest: { displayName: 'Reviewer' } })
    expect((await call(token, '/v1/bot-packages/by-name/bot-bot1')).json).toEqual({ package: { id: 'bot1' } })
    expect((await call(token, '/v1/bot-packages/by-name/nope')).json!.code).toBe('bot_package_not_found')

    const canonical = await call(token, '/v1/bot-packages/bot1/shares', 'POST', { mode: 'canonical', pinnedVersionId: 'v1' })
    expect(canonical.json!.share).toMatchObject({ pinnedVersionId: 'v1', created: true })
    const shareId = canonical.json!.share.id

    const resolved = await call(null, `/v1/bot-shares/${shareId}`)
    expect(resolved.json!.share.version).toMatchObject({ versionId: 'v1', publisher: { displayName: 'Ana' } })

    expect((await publish(token, botArchive('bot1', 'v2'), 'k2')).status).toBe(200)
    const again = await call(token, '/v1/bot-packages/bot1/shares', 'POST', { mode: 'canonical', pinnedVersionId: 'v1' })
    expect(again.json!.share).toMatchObject({ id: shareId, created: false })

    const stale = await call(token, `/v1/bot-shares/${shareId}`, 'PATCH', { pinnedVersionId: 'v2', expectedVersionId: 'v0' })
    expect(stale.status).toBe(409)
    const moved = await call(token, `/v1/bot-shares/${shareId}`, 'PATCH', { pinnedVersionId: 'v2', expectedVersionId: 'v1' })
    expect(moved.json!.share.pinnedVersionId).toBe('v2')

    expect((await call(null, `/v1/bot-shares/${shareId}?versionId=v1`)).status).toBe(409)
    const granted = await call(null, `/v1/bot-shares/${shareId}/download-grants`, 'POST', { versionId: 'v2' })
    expect((await download(granted.json!.grant.url)).bytes.equals(botArchive('bot1', 'v2'))).toBe(true)

    const listed = await call(token, '/v1/bot-shares')
    expect(listed.json!.shares[0]).toMatchObject({ id: shareId, canonical: true, pinnedVersionId: 'v2' })
    expect((await call(token, `/v1/bot-shares/${shareId}`, 'DELETE')).status).toBe(204)
    expect((await call(token, `/v1/bot-shares/${shareId}`, 'DELETE')).status).toBe(404)
  })
})
