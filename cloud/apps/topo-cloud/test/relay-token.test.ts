import { createHash, createPublicKey, generateKeyPairSync, randomBytes, verify } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLOUD_ORIGIN, cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'
import { desktopPkce, exchangeCode, postJson, signUpThroughDesktop, TestBrowser } from './browser-session'

freshCloudDatabasePerTest()

const signingKey = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ format: 'pem', type: 'pkcs8' })
  .toString()

beforeEach(() => {
  vi.stubEnv('TOPO_RELAY_SIGNING_KEY', signingKey)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

function newHost() {
  const publicKey = randomBytes(32)
  return {
    hostPublicKeyB64: publicKey.toString('base64'),
    relayHostId: createHash('sha256').update(publicKey).digest('base64url').slice(0, 16)
  }
}

async function signedIn(email = 'ana@example.test') {
  const pkce = desktopPkce()
  const session = (await exchangeCode(await signUpThroughDesktop(new TestBrowser(), pkce, email), pkce)).json
  const cloud = session.cloud as { userId: string; cloudProfileId: string }
  const capabilities = session.capabilities as { flags: Record<string, boolean> }
  return { accessToken: String(session.accessToken), cloud, capabilities }
}

function decode(segment: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(segment, 'base64url').toString()) as Record<string, unknown>
}

async function jwks() {
  return (await (await cloudFetch(`${CLOUD_ORIGIN}/v1/relay/jwks`)).json()) as {
    keys: Array<Record<string, string>>
  }
}

describe('relay-token', () => {
  it('mints an ES256 host-control token the published key verifies', async () => {
    const { accessToken, cloud, capabilities } = await signedIn()
    expect(capabilities.flags['relay.use']).toBe(true)
    const host = newHost()
    const minted = await postJson('/v1/desktop/auth/relay-token', host, accessToken)
    expect(minted.status).toBe(200)
    expect(Object.keys(minted.json).sort()).toEqual(['expiresAt', 'relayToken'])
    const [header = '', payload = '', signature = ''] = String(minted.json.relayToken).split('.')
    const [jwk = {}] = (await jwks()).keys
    expect(decode(header)).toMatchObject({ alg: 'ES256', kid: jwk.kid })
    expect(decode(payload)).toMatchObject({
      iss: 'topo-cloud-relay',
      aud: 'topo-relay',
      sub: cloud.userId,
      prof: cloud.cloudProfileId,
      relayHostId: host.relayHostId,
      purpose: 'host-control'
    })
    const ok = verify(
      'sha256',
      Buffer.from(`${header}.${payload}`),
      { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url')
    )
    expect(ok).toBe(true)
  })

  it('refuses a host id that is not the key hash, and another account for a claimed host', async () => {
    const ana = await signedIn()
    const host = newHost()
    const mismatch = await postJson('/v1/desktop/auth/relay-token', { ...host, relayHostId: 'A'.repeat(16) }, ana.accessToken)
    expect(mismatch).toMatchObject({ status: 400, json: { error: 'host_key_mismatch' } })
    expect((await postJson('/v1/desktop/auth/relay-token', host, ana.accessToken)).status).toBe(200)
    const bea = await signedIn('bea@example.test')
    const taken = await postJson('/v1/desktop/auth/relay-token', host, bea.accessToken)
    expect(taken).toMatchObject({ status: 409, json: { error: 'relay_host_owned_by_another_account' } })
    expect((await postJson('/v1/desktop/auth/relay-token', host, ana.accessToken)).status).toBe(200)
  })

  it('stays 503 relay_not_configured, with relay.use off, without a signing key', async () => {
    vi.stubEnv('TOPO_RELAY_SIGNING_KEY', '')
    const { accessToken, capabilities } = await signedIn()
    expect(capabilities.flags['relay.use']).toBe(false)
    const refused = await postJson('/v1/desktop/auth/relay-token', newHost(), accessToken)
    expect(refused).toMatchObject({ status: 503, json: { error: 'relay_not_configured' } })
    expect((await jwks()).keys).toEqual([])
  })

  it('requires a signed-in desktop', async () => {
    expect((await postJson('/v1/desktop/auth/relay-token', newHost())).status).toBe(401)
  })
})
