// Short-lived capability for one owner's artifact version: base64url(JSON).base64url(HMAC-SHA256).
import { z } from 'zod'
import { ARTIFACT_ID, OWNER_ID, VERSION_ID } from './artifact-paths'
import { decodeBase64url, encodeBase64url } from './base64url'

export const VIEW_TOKEN_TTL_SECONDS = 15 * 60

const PayloadSchema = z.object({
  o: z.string().regex(OWNER_ID),
  a: z.string().regex(ARTIFACT_ID),
  v: z.string().regex(VERSION_ID),
  e: z.number().int().positive()
})

export type ViewGrant = { owner: string; artifactId: string; versionId: string; expiresAt: number }

function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

export async function signViewToken(secret: string, grant: Omit<ViewGrant, 'expiresAt'>, now = Date.now()): Promise<{ token: string; expiresAt: number }> {
  const e = Math.floor(now / 1000) + VIEW_TOKEN_TTL_SECONDS
  const payload = encodeBase64url(new TextEncoder().encode(JSON.stringify({ o: grant.owner, a: grant.artifactId, v: grant.versionId, e })))
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(payload))
  return { token: `${payload}.${encodeBase64url(new Uint8Array(signature))}`, expiresAt: e * 1000 }
}

export async function verifyViewToken(secret: string, token: string, now = Date.now()): Promise<ViewGrant | null> {
  const parts = token.split('.')
  if (parts.length !== 2) { return null }
  const [payload, signatureText] = parts as [string, string]
  const signature = decodeBase64url(signatureText)
  const payloadBytes = decodeBase64url(payload)
  if (!signature || !payloadBytes) { return null }
  const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), signature, new TextEncoder().encode(payload))
  if (!valid) { return null }
  try {
    const parsed = PayloadSchema.parse(JSON.parse(new TextDecoder().decode(payloadBytes)))
    if (parsed.e * 1000 <= now) { return null }
    return { owner: parsed.o, artifactId: parsed.a, versionId: parsed.v, expiresAt: parsed.e * 1000 }
  } catch {
    return null
  }
}
