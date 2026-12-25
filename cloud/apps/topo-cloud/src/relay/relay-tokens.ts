// Relay JWTs for signed-in desktops: ES256 tokens the Topo relay (cloud/apps/relay-edge) verifies
// against /v1/relay/jwks. Same claims as the relay's own host-key tokens (relay-edge/src/jwt.ts).
// The signing key is TOPO_RELAY_SIGNING_KEY (P-256 PKCS#8 PEM); unset, relay tokens stay off.
import { createHash, createPrivateKey, createPublicKey, sign, type KeyObject } from 'node:crypto'
import { z } from 'zod'
import { requireDesktopCaller } from '../auth/access-token-auth'
import { cloudProfileId } from '../auth/desktop-sessions'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, readJsonBody } from '../http/json-endpoint'

export const RELAY_TOKEN_TTL_MS = 5 * 60_000
const DEFAULT_ISSUER = 'topo-cloud-relay'
const DEFAULT_AUDIENCE = 'topo-relay'

const RelayTokenBody = z.object({
  relayHostId: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
  hostPublicKeyB64: z.string().min(1).max(128)
})

type RelaySigningKey = { privateKey: KeyObject; jwk: Record<string, string> }

function relaySigningKey(env: NodeJS.ProcessEnv): RelaySigningKey | null {
  const pem = env.TOPO_RELAY_SIGNING_KEY?.replaceAll('\\n', '\n').trim()
  if (!pem) {
    return null
  }
  const privateKey = createPrivateKey(pem)
  const { crv = '', x = '', y = '' } = createPublicKey(privateKey).export({ format: 'jwk' })
  if (crv !== 'P-256') {
    throw new Error('relay_signing_key_not_p256')
  }
  // RFC 7638 thumbprint, so the kid changes only when the key does.
  const kid = createHash('sha256').update(JSON.stringify({ crv, kty: 'EC', x, y })).digest('base64url')
  return { privateKey, jwk: { kty: 'EC', crv, x, y, kid, alg: 'ES256', use: 'sig' } }
}

export function relayTokensConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.TOPO_RELAY_SIGNING_KEY?.trim())
}

/** GET /v1/relay/jwks: what the relay's RELAY_CLOUD_JWKS is set to. */
export function relayJsonWebKeySet(env: NodeJS.ProcessEnv = process.env) {
  const key = relaySigningKey(env)
  return { keys: key ? [key.jwk] : [] }
}

function relayHostIdOf(hostPublicKeyB64: string): string | null {
  const publicKey = Buffer.from(hostPublicKeyB64, 'base64')
  return publicKey.byteLength === 32
    ? createHash('sha256').update(publicKey).digest('base64url').slice(0, 16)
    : null
}

// The first account to ask for a host keeps it; another account gets 409.
async function claimRelayHost(relayHostId: string, userId: string, now: number): Promise<boolean> {
  const db = await getDatabase()
  await db.execute({
    sql: 'INSERT OR IGNORE INTO relay_hosts (relay_host_id, user_id, created_at) VALUES (?, ?, ?)',
    args: [relayHostId, userId, now]
  })
  const owner = (
    await db.execute({ sql: 'SELECT user_id FROM relay_hosts WHERE relay_host_id = ?', args: [relayHostId] })
  ).rows[0]
  return String(owner?.user_id) === userId
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

/** POST /v1/desktop/auth/relay-token: body `{ relayHostId, hostPublicKeyB64 }`. */
export async function mintRelayToken(request: Request, now = Date.now(), env = process.env) {
  const key = relaySigningKey(env)
  if (!key) {
    throw new HttpError(503, 'relay_not_configured')
  }
  const caller = await requireDesktopCaller(request)
  const body = await readJsonBody(request, RelayTokenBody)
  if (relayHostIdOf(body.hostPublicKeyB64) !== body.relayHostId) {
    throw new HttpError(400, 'host_key_mismatch')
  }
  if (!(await claimRelayHost(body.relayHostId, caller.userId, now))) {
    throw new HttpError(409, 'relay_host_owned_by_another_account')
  }
  const iat = Math.floor(now / 1000)
  const exp = Math.floor((now + RELAY_TOKEN_TTL_MS) / 1000)
  const claims = {
    iss: env.TOPO_RELAY_ISSUER?.trim() || DEFAULT_ISSUER,
    aud: env.TOPO_RELAY_AUDIENCE?.trim() || DEFAULT_AUDIENCE,
    sub: caller.userId,
    prof: cloudProfileId(caller.userId, caller.session.localProfileId),
    ...(caller.activeOrgId ? { org: caller.activeOrgId } : {}),
    relayHostId: body.relayHostId,
    purpose: 'host-control',
    iat,
    exp
  }
  return { relayToken: signJwt(key, claims), expiresAt: exp * 1000 }
}

function signJwt(key: RelaySigningKey, claims: Record<string, unknown>): string {
  const signingInput = `${encode({ alg: 'ES256', typ: 'JWT', kid: key.jwk.kid })}.${encode(claims)}`
  const signature = sign('sha256', Buffer.from(signingInput), {
    key: key.privateKey,
    dsaEncoding: 'ieee-p1363'
  }).toString('base64url')
  return `${signingInput}.${signature}`
}

/** An ES256 JWT under the relay key (verifiable at /v1/relay/jwks); null while the key is unset. */
export function signWithRelayKey(
  claims: Record<string, unknown>,
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const key = relaySigningKey(env)
  return key ? signJwt(key, claims) : null
}
