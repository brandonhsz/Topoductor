// Topo Cloud relay tokens on the solo relay: signed-in accounts reach /v1/assign without the
// host allowlist, and their keys never stand in for the relay's own issuer (or the reverse).
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose'
import { beforeAll, describe, expect, it } from 'vitest'
import { verifyRelayJwt } from '../src/jwt'
import { handleSoloRoute } from '../src/solo/solo-director'
import { soloAllowedHostIds, type SoloEnv } from '../src/solo/solo-env'

const ORIGIN = 'https://relay.test.invalid'
const CLOUD_ISSUER = 'topo-cloud-relay'
const HOST = 'h'.repeat(16)
let env: SoloEnv
let cloudKey: CryptoKey
let soloKey: CryptoKey

function token(key: CryptoKey, kid: string, issuer: string, relayHostId = HOST): Promise<string> {
  return new SignJWT({ prof: 'cp_ana', relayHostId, purpose: 'host-control' })
    .setProtectedHeader({ alg: 'ES256', kid })
    .setSubject('user-ana')
    .setIssuer(issuer)
    .setAudience('topo-relay')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(key)
}

beforeAll(async () => {
  const cloud = await generateKeyPair('ES256', { extractable: true })
  const solo = await generateKeyPair('ES256', { extractable: true })
  cloudKey = cloud.privateKey
  soloKey = solo.privateKey
  const assigned = { soloAssign: async () => 1 }
  env = {
    RELAY_JWT_AUDIENCE: 'topo-relay',
    RELAY_AUTH_ISSUER: 'topo-relay-solo',
    RELAY_JWKS: JSON.stringify({ keys: [{ ...(await exportJWK(solo.publicKey)), kid: 'solo-1', alg: 'ES256' }] }),
    RELAY_CLOUD_JWKS: JSON.stringify({ keys: [{ ...(await exportJWK(cloud.publicKey)), kid: 'cloud-1', alg: 'ES256' }] }),
    RELAY_CLOUD_ISSUER: CLOUD_ISSUER,
    SOLO_CHALLENGE_KEY: 'k'.repeat(40),
    SOLO_ALLOWED_HOST_IDS: '',
    HOST_RELAY: { idFromName: (name: string) => name, get: () => assigned }
  } as unknown as SoloEnv
})

async function assign(relayToken: string): Promise<Response> {
  const response = await handleSoloRoute(
    new Request(`${ORIGIN}/v1/assign`, {
      method: 'POST',
      headers: { authorization: `Bearer ${relayToken}` },
      body: JSON.stringify({ v: 1, relayHostId: HOST })
    }),
    env
  )
  if (!response) { throw new Error('not a solo route') }
  return response
}

describe('solo relay with Topo Cloud tokens', () => {
  it('verifies a cloud token with the account identity and marks it cloud', async () => {
    expect(await verifyRelayJwt(env, await token(cloudKey, 'cloud-1', CLOUD_ISSUER))).toMatchObject({
      ok: true,
      cloud: true,
      claims: { userId: 'user-ana', profileId: 'cp_ana', relayHostId: HOST }
    })
    expect(await verifyRelayJwt(env, await token(soloKey, 'solo-1', 'topo-relay-solo'))).toMatchObject({ ok: true, cloud: false })
  })

  it('refuses either key under the other issuer', async () => {
    expect(await verifyRelayJwt(env, await token(cloudKey, 'cloud-1', 'topo-relay-solo'))).toMatchObject({ ok: false })
    expect(await verifyRelayJwt(env, await token(soloKey, 'solo-1', CLOUD_ISSUER))).toMatchObject({ ok: false })
    expect(await verifyRelayJwt(env, await token(cloudKey, 'solo-1', 'topo-relay-solo'))).toMatchObject({ ok: false })
  })

  it('assigns a cloud-token host outside the allowlist; a host-key token there stays 403', async () => {
    expect((await assign(await token(cloudKey, 'cloud-1', CLOUD_ISSUER))).status).toBe(200)
    const refused = await assign(await token(soloKey, 'solo-1', 'topo-relay-solo'))
    expect(refused.status).toBe(403)
    expect(await refused.json()).toEqual({ error: 'host_not_allowed' })
  })

  it('ignores cloud keys unless both the key set and the issuer are set', async () => {
    const withoutIssuer = { ...env, RELAY_CLOUD_ISSUER: undefined } as SoloEnv
    expect(await verifyRelayJwt(withoutIssuer, await token(cloudKey, 'cloud-1', CLOUD_ISSUER))).toMatchObject({ ok: false })
  })

  it('adds SOLO_ADDED_HOST_IDS to the secret allowlist', () => {
    const ids = soloAllowedHostIds({ ...env, SOLO_ALLOWED_HOST_IDS: 'a'.repeat(16), SOLO_ADDED_HOST_IDS: ` ${'b'.repeat(16)} ,bad` } as SoloEnv)
    expect([...ids].sort()).toEqual(['a'.repeat(16), 'b'.repeat(16)])
  })
})
