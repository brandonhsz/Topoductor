// Relay JWT verification: same claims, algorithm, issuer and audience as the GCE cells
// (cloud/apps/relay/src/authentication/relay-token-verifier.ts), and the same stale-if-error JWKS cache, reused
// unchanged, so an auth outage does not turn valid hosts away with 4401. A cold isolate also falls
// back to the colo's last good set (jwks-persist.ts), and "could not get keys" is reported apart
// from "token invalid" so callers never treat an outage as a bad credential.
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify, type JSONWebKeySet, type JWTVerifyGetKey } from 'jose'
import { z } from 'zod'
import { createStaleIfErrorJWKSet } from '../../relay/src/authentication/stale-if-error-jwks'
import { KeysUnavailableError, persistingFetch, withPersistedFallback } from './jwks-persist'
import type { EdgeClaims, Env } from './env'

export const HOST_ID = /^[A-Za-z0-9_-]{16}$/

const ClaimsSchema = z.object({
  sub: z.string().min(1),
  prof: z.string().min(1),
  org: z.string().min(1).optional(),
  relayHostId: z.string().regex(HOST_ID),
  purpose: z.literal('host-control'),
  exp: z.number().int().positive()
})

// Per isolate: the Worker and each object keep their own cache, keyed by where the keys come from.
const keySets = new Map<string, JWTVerifyGetKey>()

function keysFor(env: Env): JWTVerifyGetKey {
  const source = env.RELAY_JWKS_URL ?? `inline:${env.RELAY_JWKS ?? ''}`
  let keys = keySets.get(source)
  if (!keys) {
    const url = env.RELAY_JWKS_URL
    keys = url
      ? withPersistedFallback(
          url,
          createStaleIfErrorJWKSet(new URL(url), { fetch: persistingFetch(url) })
        )
      : createLocalJWKSet(JSON.parse(env.RELAY_JWKS ?? '{"keys":[]}') as JSONWebKeySet)
    keySets.set(source, keys)
  }
  return keys
}

type CloudKeys = { kids: Set<string>; keys: JWTVerifyGetKey; issuer: string }
const cloudKeySets = new Map<string, CloudKeys | null>()

// Topo Cloud's signing keys, or null when the pair (RELAY_CLOUD_JWKS, RELAY_CLOUD_ISSUER) is unset.
function cloudKeysFor(env: Env): CloudKeys | null {
  if (!env.RELAY_CLOUD_JWKS || !env.RELAY_CLOUD_ISSUER) { return null }
  const source = `${env.RELAY_CLOUD_ISSUER}\0${env.RELAY_CLOUD_JWKS}`
  if (!cloudKeySets.has(source)) {
    const set = JSON.parse(env.RELAY_CLOUD_JWKS) as JSONWebKeySet
    const kids = new Set(set.keys.map((key) => key.kid).filter((kid): kid is string => Boolean(kid)))
    cloudKeySets.set(source, { kids, keys: createLocalJWKSet(set), issuer: env.RELAY_CLOUD_ISSUER })
  }
  return cloudKeySets.get(source) ?? null
}

// `cloud`: signed by Topo Cloud for a signed-in account, not by this relay's own issuer.
export type RelayJwtResult =
  | { ok: true; claims: EdgeClaims; cloud: boolean }
  | { ok: false; reason: 'invalid' | 'keys_unavailable' }

export async function verifyRelayJwt(env: Env, token: string): Promise<RelayJwtResult> {
  try {
    const cloudKeys = cloudKeysFor(env)
    const kid = cloudKeys ? decodeProtectedHeader(token).kid : undefined
    const cloud = Boolean(cloudKeys && kid && cloudKeys.kids.has(kid))
    const issuer = cloud ? cloudKeys?.issuer : env.RELAY_AUTH_ISSUER
    const { payload } = await jwtVerify(token, cloud && cloudKeys ? cloudKeys.keys : keysFor(env), {
      audience: env.RELAY_JWT_AUDIENCE,
      algorithms: ['ES256'],
      ...(issuer ? { issuer } : {})
    })
    const claims = ClaimsSchema.parse(payload)
    return {
      ok: true,
      claims: {
        userId: claims.sub,
        profileId: claims.prof,
        organizationId: claims.org ?? '',
        relayHostId: claims.relayHostId,
        exp: claims.exp * 1000
      },
      cloud
    }
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof KeysUnavailableError ? 'keys_unavailable' : 'invalid'
    }
  }
}

export function readBearer(value: string | null): string | null {
  return /^Bearer ([^\s]+)$/.exec(value ?? '')?.[1] ?? null
}
