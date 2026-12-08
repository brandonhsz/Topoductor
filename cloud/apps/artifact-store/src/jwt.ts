// Relay JWT verification, as in relay-edge/src/jwt.ts: ES256, audience, optional issuer, and the
// relay's stale-if-error JWKS cache. "Could not get keys" stays apart from "token invalid".
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet, type JWTVerifyGetKey } from 'jose'
import { z } from 'zod'
import { createStaleIfErrorJWKSet } from '../../relay/src/authentication/stale-if-error-jwks'
import { encodeBase64url } from './base64url'
import type { Env } from './env'

const ClaimsSchema = z.object({ sub: z.string().min(1), prof: z.string().min(1) })

class KeysUnavailableError extends Error {
  constructor() {
    super('relay_jwks_unavailable')
  }
}

const keySets = new Map<string, JWTVerifyGetKey>()

function isVerdict(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'ERR_JWKS_NO_MATCHING_KEY' || code === 'ERR_JWKS_MULTIPLE_MATCHING_KEYS'
}

function remoteKeys(url: string): JWTVerifyGetKey {
  const remote = createStaleIfErrorJWKSet(new URL(url))
  return async (protectedHeader, token) => {
    try {
      return await remote(protectedHeader, token)
    } catch (error) {
      if (isVerdict(error)) { throw error }
      throw new KeysUnavailableError()
    }
  }
}

function keysFor(env: Env): JWTVerifyGetKey | null {
  if (!env.RELAY_JWKS_URL && !env.RELAY_JWKS) { return null }
  const source = env.RELAY_JWKS_URL ?? `inline:${env.RELAY_JWKS}`
  let keys = keySets.get(source)
  if (!keys) {
    keys = env.RELAY_JWKS_URL
      ? remoteKeys(env.RELAY_JWKS_URL)
      : createLocalJWKSet(JSON.parse(env.RELAY_JWKS!) as JSONWebKeySet)
    keySets.set(source, keys)
  }
  return keys
}

// Never stored raw: the bucket only sees this hash of the user and profile.
export async function ownerId(sub: string, prof: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${sub}\0${prof}`))
  return encodeBase64url(new Uint8Array(digest))
}

export type OwnerResult = { ok: true; owner: string } | { ok: false; reason: 'invalid' | 'keys_unavailable' }

export async function verifyOwner(env: Env, authorization: string | null): Promise<OwnerResult> {
  const token = /^Bearer ([^\s]+)$/.exec(authorization ?? '')?.[1]
  if (!token) { return { ok: false, reason: 'invalid' } }
  let keys: JWTVerifyGetKey | null
  try {
    keys = keysFor(env)
  } catch {
    keys = null
  }
  if (!keys) { return { ok: false, reason: 'keys_unavailable' } }
  try {
    const { payload } = await jwtVerify(token, keys, {
      audience: env.RELAY_JWT_AUDIENCE,
      algorithms: ['ES256'],
      ...(env.RELAY_AUTH_ISSUER ? { issuer: env.RELAY_AUTH_ISSUER } : {})
    })
    const claims = ClaimsSchema.parse(payload)
    return { ok: true, owner: await ownerId(claims.sub, claims.prof) }
  } catch (error) {
    return { ok: false, reason: error instanceof KeysUnavailableError ? 'keys_unavailable' : 'invalid' }
  }
}
