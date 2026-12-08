import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from 'jose'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../src/index'
import type { Env } from '../src/env'
import { memoryBucket, type MemoryBucket } from './r2-memory'

const ORIGIN = 'https://artifacts.test.invalid'
const ISSUER = 'topo-relay-solo'
const ARTIFACT = 'art-0123456789'
const MIB = 1024 * 1024

let signingKey: CryptoKey
let foreignKey: CryptoKey
let jwks: string
let bucket: MemoryBucket
let env: Env

beforeAll(async () => {
  const pair = await generateKeyPair('ES256', { extractable: true })
  signingKey = pair.privateKey
  foreignKey = (await generateKeyPair('ES256')).privateKey
  jwks = JSON.stringify({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'ES256', use: 'sig' }] })
})

beforeEach(() => {
  bucket = memoryBucket()
  env = {
    ARTIFACTS: bucket,
    RELAY_JWKS: jwks,
    RELAY_JWT_AUDIENCE: 'topo-relay',
    RELAY_AUTH_ISSUER: ISSUER,
    VIEW_SIGNING_KEY: 'v'.repeat(48)
  }
})

afterEach(() => {
  vi.useRealTimers()
})

type Identity = { sub?: string; prof?: string; key?: CryptoKey; audience?: string }

function mint({ sub = 'user-1', prof = 'profile-1', key = signingKey, audience = 'topo-relay' }: Identity = {}) {
  const claims: Record<string, unknown> = { prof }
  if (prof === '') { delete claims.prof }
  const jwt = new SignJWT(claims).setProtectedHeader({ alg: 'ES256', kid: 'k1' }).setIssuer(ISSUER).setAudience(audience).setExpirationTime('5m')
  if (sub) { jwt.setSubject(sub) }
  return jwt.sign(key)
}

async function call(method: string, path: string, init: { token?: string | null; body?: BodyInit; json?: unknown; contentType?: string } = {}) {
  const headers = new Headers()
  const token = init.token === undefined ? await mint() : init.token
  if (token) { headers.set('authorization', `Bearer ${token}`) }
  let body = init.body
  if (init.json !== undefined) {
    body = JSON.stringify(init.json)
    headers.set('content-type', 'application/json')
  }
  if (init.contentType) { headers.set('content-type', init.contentType) }
  return worker.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body }), env)
}

const files = (artifact = ARTIFACT, version = 'v1') => `/v1/claude-artifacts/${artifact}/versions/${version}/files`

async function put(path: string, content: string | Uint8Array, opts: { version?: string; contentType?: string; token?: string } = {}) {
  return call('PUT', `${files(ARTIFACT, opts.version)}/${path}`, {
    body: content,
    contentType: opts.contentType ?? 'text/html',
    token: opts.token
  })
}

async function view(entryPath: string, opts: { version?: string; token?: string } = {}) {
  return call('POST', `/v1/claude-artifacts/${ARTIFACT}/versions/${opts.version ?? 'v1'}/view`, {
    json: { entryPath },
    token: opts.token
  })
}

function get(url: string) {
  return worker.fetch(new Request(url), env)
}

describe('health', () => {
  it('answers without auth', async () => {
    const response = await worker.fetch(new Request(`${ORIGIN}/__health`), env)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
  })
})

describe('auth', () => {
  it('refuses a request without a JWT', async () => {
    expect((await put('index.html', '<p>', { token: '' })).status).toBe(401)
    expect((await call('PUT', `${files()}/index.html`, { token: null, body: 'x' })).status).toBe(401)
  })

  it('refuses a JWT signed by an unknown key, for another audience, or missing sub/prof', async () => {
    expect((await put('index.html', 'x', { token: await mint({ key: foreignKey }) })).status).toBe(401)
    expect((await put('index.html', 'x', { token: await mint({ audience: 'other' }) })).status).toBe(401)
    expect((await put('index.html', 'x', { token: await mint({ prof: '' }) })).status).toBe(401)
    expect((await put('index.html', 'x', { token: await mint({ sub: '' }) })).status).toBe(401)
    expect((await put('index.html', 'x', { token: 'not-a-jwt' })).status).toBe(401)
    expect(bucket.keys()).toEqual([])
  })

  it('answers 503 when the key set cannot be fetched', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('connection refused')
    })
    try {
      env = { ...env, RELAY_JWKS: undefined, RELAY_JWKS_URL: 'https://auth.test.invalid/jwks/down' }
      expect((await put('index.html', 'x')).status).toBe(503)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('upload and view', () => {
  it('stores files under the owner and serves them through a signed URL', async () => {
    const created = await put('index.html', '<link href="app.css">', { contentType: 'text/html; charset=utf-8' })
    expect(created.status).toBe(201)
    expect(await created.json()).toEqual({ path: 'index.html', byteSize: 21 })
    expect((await put('assets/app.css', 'body{}', { contentType: 'text/css' })).status).toBe(201)
    expect(bucket.keys()).toHaveLength(2)
    expect(bucket.keys().every((key) => key.endsWith(`/${ARTIFACT}/v1/index.html`) || key.endsWith(`/${ARTIFACT}/v1/assets/app.css`))).toBe(true)

    const viewed = await view('index.html')
    expect(viewed.status).toBe(200)
    const { contentUrl, expiresAt } = (await viewed.json()) as { contentUrl: string; expiresAt: string }
    expect(contentUrl).toMatch(new RegExp(`^${ORIGIN}/v/[^/]+/index\\.html$`))
    const ttl = Date.parse(expiresAt) - Date.now()
    expect(ttl).toBeGreaterThan(14 * 60 * 1000)
    expect(ttl).toBeLessThanOrEqual(15 * 60 * 1000)

    const page = await get(contentUrl)
    expect(page.status).toBe(200)
    expect(await page.text()).toBe('<link href="app.css">')
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(page.headers.get('cache-control')).toBe('private, max-age=300')
    expect(page.headers.get('x-content-type-options')).toBe('nosniff')
    expect(page.headers.get('content-security-policy')).toBe('frame-ancestors *')

    const css = await get(new URL('assets/app.css', contentUrl).toString())
    expect(css.status).toBe(200)
    expect(css.headers.get('content-type')).toBe('text/css')
    expect(await css.text()).toBe('body{}')
    expect((await get(new URL('missing.js', contentUrl).toString())).status).toBe(404)
  })

  it('keeps binary bytes intact', async () => {
    const bytes = new Uint8Array([0, 255, 1, 254, 128])
    expect((await put('img/a.png', bytes, { contentType: 'image/png' })).status).toBe(201)
    const { contentUrl } = (await (await view('img/a.png')).json()) as { contentUrl: string }
    const image = await get(contentUrl)
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytes)
  })

  it('answers 404 for a view of a missing entry', async () => {
    expect((await view('index.html')).status).toBe(404)
  })

  it('refuses an expired view token', async () => {
    await put('index.html', 'x')
    const { contentUrl } = (await (await view('index.html')).json()) as { contentUrl: string }
    vi.useFakeTimers({ now: Date.now() + 15 * 60 * 1000 + 1000, toFake: ['Date'] })
    expect((await get(contentUrl)).status).toBe(403)
  })

  it('refuses a tampered view token', async () => {
    await put('index.html', 'x')
    const { contentUrl } = (await (await view('index.html')).json()) as { contentUrl: string }
    const token = new URL(contentUrl).pathname.split('/')[2]!
    const [payload, signature] = token.split('.') as [string, string]
    const flipped = signature[0] === 'A' ? 'B' : 'A'
    const forged = `${payload}.${flipped}${signature.slice(1)}`
    expect((await get(`${ORIGIN}/v/${forged}/index.html`)).status).toBe(403)
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>
    const longer = Buffer.from(JSON.stringify({ ...decoded, e: Number(decoded.e) + 3600 })).toString('base64url')
    expect((await get(`${ORIGIN}/v/${longer}.${signature}/index.html`)).status).toBe(403)
    expect((await get(`${ORIGIN}/v/garbage/index.html`)).status).toBe(403)
  })

  it('refuses a token signed with another key', async () => {
    await put('index.html', 'x')
    const { contentUrl } = (await (await view('index.html')).json()) as { contentUrl: string }
    env = { ...env, VIEW_SIGNING_KEY: 'w'.repeat(48) }
    expect((await get(contentUrl)).status).toBe(403)
  })
})

describe('path validation', () => {
  it.each([
    ['..%2Fescape.html'],
    ['a%2F..%2F..%2Fescape.html'],
    ['a%5Cb.html'],
    ['%2Fabs.html'],
    ['a%2F.%2Fb.html'],
    ['a%2F%2Fb.html']
  ])('rejects %s with 400', async (path) => {
    expect((await put(path, 'x')).status).toBe(400)
    expect(bucket.keys()).toEqual([])
  })

  it('rejects traversal in the view entry and in signed GETs', async () => {
    await put('index.html', 'x')
    expect((await view('../index.html')).status).toBe(400)
    expect((await view('/index.html')).status).toBe(400)
    const { contentUrl } = (await (await view('index.html')).json()) as { contentUrl: string }
    const token = new URL(contentUrl).pathname.split('/')[2]!
    expect((await get(`${ORIGIN}/v/${token}/..%2F..%2Fv2%2Findex.html`)).status).toBe(400)
  })

  it('rejects malformed artifact and version ids', async () => {
    expect((await call('PUT', `${files('short')}/index.html`, { body: 'x' })).status).toBe(400)
    expect((await call('PUT', `${files(ARTIFACT, 'bad%20id')}/index.html`, { body: 'x' })).status).toBe(400)
    expect((await call('PUT', `${files('a'.repeat(65))}/index.html`, { body: 'x' })).status).toBe(400)
  })
})

describe('size limit', () => {
  it('refuses a single file over 64 MiB', async () => {
    expect((await put('big.bin', new Uint8Array(64 * MIB + 1), { contentType: 'application/octet-stream' })).status).toBe(413)
    expect(bucket.keys()).toEqual([])
  })

  it('refuses a file that takes the version past 64 MiB, but allows replacing one', async () => {
    expect((await put('a.bin', new Uint8Array(40 * MIB))).status).toBe(201)
    expect((await put('b.bin', new Uint8Array(30 * MIB))).status).toBe(413)
    expect((await put('a.bin', new Uint8Array(60 * MIB))).status).toBe(201)
    expect((await put('b.bin', new Uint8Array(4 * MIB))).status).toBe(201)
    expect((await put('b.bin', new Uint8Array(5 * MIB))).status).toBe(413)
  })
})

describe('inherit', () => {
  it('copies only the files the new version lacks', async () => {
    await put('index.html', 'old index', { version: 'v1' })
    await put('app.css', 'old css', { version: 'v1' })
    await put('lib/a.js', 'a', { version: 'v1' })
    await put('index.html', 'new index', { version: 'v2' })

    const inherited = await call('POST', `/v1/claude-artifacts/${ARTIFACT}/versions/v2/inherit`, { json: { fromVersionId: 'v1' } })
    expect(inherited.status).toBe(200)
    const { copied } = (await inherited.json()) as { copied: string[] }
    expect(copied.sort()).toEqual(['app.css', 'lib/a.js'])

    const { contentUrl } = (await (await view('index.html', { version: 'v2' })).json()) as { contentUrl: string }
    expect(await (await get(contentUrl)).text()).toBe('new index')
    const css = await get(new URL('app.css', contentUrl).toString())
    expect(await css.text()).toBe('old css')
    expect(css.headers.get('content-type')).toBe('text/html')
  })

  it('rejects a malformed fromVersionId', async () => {
    const response = await call('POST', `/v1/claude-artifacts/${ARTIFACT}/versions/v2/inherit`, { json: { fromVersionId: '../v1' } })
    expect(response.status).toBe(400)
  })
})

describe('owner isolation', () => {
  it('another sub or profile neither sees nor inherits the files', async () => {
    await put('index.html', 'secret')
    for (const other of [await mint({ sub: 'user-2' }), await mint({ prof: 'profile-2' })]) {
      expect((await view('index.html', { token: other })).status).toBe(404)
      const inherited = await call('POST', `/v1/claude-artifacts/${ARTIFACT}/versions/v2/inherit`, {
        json: { fromVersionId: 'v1' },
        token: other
      })
      expect(inherited.status).toBe(200)
      expect(await inherited.json()).toEqual({ copied: [] })
      expect((await call('DELETE', `/v1/claude-artifacts/${ARTIFACT}`, { token: other })).status).toBe(204)
    }
    expect(bucket.keys()).toHaveLength(1)
    expect((await view('index.html')).status).toBe(200)
  })

  it('a token for one version cannot read another version', async () => {
    await put('index.html', 'one', { version: 'v1' })
    await put('index.html', 'two', { version: 'v2' })
    const { contentUrl } = (await (await view('index.html', { version: 'v1' })).json()) as { contentUrl: string }
    expect(await (await get(contentUrl)).text()).toBe('one')
  })
})

describe('delete', () => {
  it('deletes one version, then the whole artifact, idempotently', async () => {
    await put('index.html', '1', { version: 'v1' })
    await put('a.css', '1', { version: 'v1' })
    await put('b.css', '1', { version: 'v1' })
    await put('index.html', '2', { version: 'v2' })
    await call('PUT', `${files('other-0123456789', 'v1')}/index.html`, { body: 'keep' })

    expect((await call('DELETE', `/v1/claude-artifacts/${ARTIFACT}/versions/v1`)).status).toBe(204)
    expect(bucket.keys().filter((key) => key.includes(`/${ARTIFACT}/v1/`))).toEqual([])
    expect(bucket.keys()).toHaveLength(2)
    expect((await call('DELETE', `/v1/claude-artifacts/${ARTIFACT}/versions/v1`)).status).toBe(204)

    expect((await call('DELETE', `/v1/claude-artifacts/${ARTIFACT}`)).status).toBe(204)
    expect(bucket.keys()).toHaveLength(1)
    expect(bucket.keys()[0]).toContain('/other-0123456789/v1/index.html')
    expect((await call('DELETE', `/v1/claude-artifacts/${ARTIFACT}`)).status).toBe(204)
  })

  it('requires auth', async () => {
    expect((await call('DELETE', `/v1/claude-artifacts/${ARTIFACT}`, { token: null })).status).toBe(401)
  })
})

describe('routing', () => {
  it('answers 404 for unknown routes', async () => {
    expect((await call('GET', '/v1/claude-artifacts')).status).toBe(404)
  })
})
