import { generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveConnectorToken } from '../src/connector/connector-tokens'
import { freshCloudDatabasePerTest } from './cloud-test-server'
import {
  desktopPkce,
  exchangeCode,
  MACHINE_ID,
  postJson,
  signUpThroughDesktop,
  TestBrowser
} from './browser-session'

freshCloudDatabasePerTest()

afterEach(() => {
  vi.useRealTimers()
})

type HostKey = { privateKey: KeyObject; publicKey: string }

function newHostKey(): HostKey {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const jwk = publicKey.export({ format: 'jwk' })
  return { privateKey, publicKey: String(jwk.x) }
}

// Byte-for-byte what signConnectorHostProof (src/main/connector-cloud/connector-host-key.ts) sends.
function hostProof(
  key: HostKey,
  options: { userId: string; machineId: string; signedAt?: number; reset?: boolean; nonce?: string }
) {
  const signedAt = options.signedAt ?? Date.now()
  const nonce = options.nonce ?? randomBytes(16).toString('base64url')
  const message = [
    'topo-connector-host-proof/v1',
    options.userId,
    options.machineId,
    key.publicKey,
    String(signedAt),
    nonce,
    options.reset ? 'reset' : 'mint'
  ].join('\n')
  return {
    publicKey: key.publicKey,
    signedAt,
    nonce,
    signature: sign(null, Buffer.from(message), key.privateKey).toString('base64url'),
    ...(options.reset ? { reset: true as const } : {})
  }
}

async function signedIn() {
  const pkce = desktopPkce()
  const session = (await exchangeCode(await signUpThroughDesktop(new TestBrowser(), pkce), pkce))
    .json
  const cloud = session.cloud as { userId: string }
  return { accessToken: String(session.accessToken), userId: cloud.userId }
}

function mint(accessToken: string, body: Record<string, unknown>) {
  return postJson('/v1/desktop/auth/connector-token', body, accessToken)
}

describe('connector-token', () => {
  it('mints a 5-minute token bound to the account and machine, without a wake token', async () => {
    const { accessToken, userId } = await signedIn()
    const before = Date.now()
    const minted = await mint(accessToken, { machineId: MACHINE_ID })
    expect(minted.status).toBe(200)
    expect(Object.keys(minted.json).sort()).toEqual(['connectorToken', 'expiresAt'])
    expect(Number(minted.json.expiresAt)).toBeGreaterThanOrEqual(before + 5 * 60_000)
    expect(await resolveConnectorToken(String(minted.json.connectorToken))).toEqual({
      userId,
      machineId: MACHINE_ID,
      hostKeyVerified: false
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(before + 5 * 60_000 + 1_000)
    expect(await resolveConnectorToken(String(minted.json.connectorToken))).toBeNull()
  })

  it('needs a valid access token and a well-formed machine id', async () => {
    expect(await mint('tca_forged', { machineId: MACHINE_ID })).toEqual({
      status: 401,
      json: { error: 'invalid_token' }
    })
    const { accessToken } = await signedIn()
    expect(await mint(accessToken, { machineId: 'bad id' })).toEqual({
      status: 400,
      json: { error: 'invalid_request' }
    })
  })

  it('refuses a different machine than the session is bound to', async () => {
    const { accessToken } = await signedIn()
    expect(await mint(accessToken, { machineId: 'another_machine_000001' })).toEqual({
      status: 403,
      json: { error: 'machine_mismatch' }
    })
  })

  it('registers the first host key, then requires and verifies it', async () => {
    const { accessToken, userId } = await signedIn()
    const key = newHostKey()
    const first = await mint(accessToken, {
      machineId: MACHINE_ID,
      hostKey: hostProof(key, { userId, machineId: MACHINE_ID })
    })
    expect(first.status).toBe(200)
    expect(await resolveConnectorToken(String(first.json.connectorToken))).toMatchObject({
      hostKeyVerified: true
    })
    expect(await mint(accessToken, { machineId: MACHINE_ID })).toEqual({
      status: 403,
      json: { error: 'host_proof_required' }
    })
    expect(
      await mint(accessToken, {
        machineId: MACHINE_ID,
        hostKey: hostProof(newHostKey(), { userId, machineId: MACHINE_ID })
      })
    ).toEqual({ status: 403, json: { error: 'host_key_mismatch' } })
  })

  it('refuses forged, stale and replayed proofs', async () => {
    const { accessToken, userId } = await signedIn()
    const key = newHostKey()
    const forged = hostProof(key, { userId: 'usr_someone_else', machineId: MACHINE_ID })
    expect(await mint(accessToken, { machineId: MACHINE_ID, hostKey: forged })).toEqual({
      status: 403,
      json: { error: 'host_proof_invalid' }
    })
    const stale = await mint(accessToken, {
      machineId: MACHINE_ID,
      hostKey: hostProof(key, { userId, machineId: MACHINE_ID, signedAt: Date.now() - 10 * 60_000 })
    })
    expect(stale.status).toBe(403)
    expect(stale.json.error).toBe('host_proof_stale')
    expect(typeof stale.json.serverTime).toBe('number')
    const proof = hostProof(key, { userId, machineId: MACHINE_ID })
    expect((await mint(accessToken, { machineId: MACHINE_ID, hostKey: proof })).status).toBe(200)
    expect(await mint(accessToken, { machineId: MACHINE_ID, hostKey: proof })).toEqual({
      status: 403,
      json: { error: 'host_proof_replayed' }
    })
  })

  it('replaces a key with reset only soon after a fresh sign-in', async () => {
    const { accessToken, userId } = await signedIn()
    await mint(accessToken, {
      machineId: MACHINE_ID,
      hostKey: hostProof(newHostKey(), { userId, machineId: MACHINE_ID })
    })
    const replacement = newHostKey()
    expect(
      (
        await mint(accessToken, {
          machineId: MACHINE_ID,
          hostKey: hostProof(replacement, { userId, machineId: MACHINE_ID, reset: true })
        })
      ).status
    ).toBe(200)
  })

  it('refuses reset long after sign-in, even with a refreshed access token', async () => {
    const pkce = desktopPkce()
    const session = (await exchangeCode(await signUpThroughDesktop(new TestBrowser(), pkce), pkce))
      .json
    const userId = (session.cloud as { userId: string }).userId
    await mint(String(session.accessToken), {
      machineId: MACHINE_ID,
      hostKey: hostProof(newHostKey(), { userId, machineId: MACHINE_ID })
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 16 * 60_000)
    const refreshed = await postJson('/v1/desktop/auth/refresh', {
      refreshToken: session.refreshToken
    })
    expect(refreshed.status).toBe(200)
    expect(
      await mint(String(refreshed.json.accessToken), {
        machineId: MACHINE_ID,
        hostKey: hostProof(newHostKey(), { userId, machineId: MACHINE_ID, reset: true })
      })
    ).toEqual({ status: 403, json: { error: 'recent_sign_in_required' } })
  })
})
