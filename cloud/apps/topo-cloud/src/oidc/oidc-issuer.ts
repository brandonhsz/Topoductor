// Topo's OIDC issuer at <origin>/oidc: short-lived RS256 tokens a Topo project hands to a cloud
// provider (AWS AssumeRoleWithWebIdentity). The signing key is TOPO_CLOUD_OIDC_PRIVATE_KEY (PKCS#8 PEM).
import { createHash, createPrivateKey, createPublicKey, sign, type KeyObject } from 'node:crypto'
import { z } from 'zod'
import { requireDesktopCaller } from '../auth/access-token-auth'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { publicOrigin } from '../http/public-origin'

const DEFAULT_AUDIENCE = 'sts.amazonaws.com'
const DEFAULT_TTL_SECONDS = 300
const ID = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/)

const MintSchema = z.object({
  projectId: ID,
  principalKind: z.enum(['user-workspace', 'bot', 'snapshot-build']),
  principalId: ID,
  audience: z.string().min(1).max(256).optional(),
  ttlSeconds: z.number().int().min(60).max(900).optional()
})

type SigningKey = { privateKey: KeyObject; jwk: Record<string, string> }

function signingKey(env: NodeJS.ProcessEnv = process.env): SigningKey {
  const pem = env.TOPO_CLOUD_OIDC_PRIVATE_KEY?.replaceAll('\\n', '\n').trim()
  if (!pem) {
    throw new HttpError(503, 'oidc_not_configured')
  }
  const privateKey = createPrivateKey(pem)
  const publicJwk = createPublicKey(privateKey).export({ format: 'jwk' }) as { n: string; e: string }
  // RFC 7638 thumbprint, so the kid changes only when the key does.
  const kid = createHash('sha256')
    .update(JSON.stringify({ e: publicJwk.e, kty: 'RSA', n: publicJwk.n }))
    .digest('base64url')
  return { privateKey, jwk: { kty: 'RSA', n: publicJwk.n, e: publicJwk.e, kid, alg: 'RS256', use: 'sig' } }
}

export function oidcIssuer(request: Request): string {
  return `${publicOrigin(request)}/oidc`
}

export function openIdConfiguration(request: Request) {
  const issuer = oidcIssuer(request)
  return {
    issuer,
    jwks_uri: `${issuer}/jwks`,
    response_types_supported: ['id_token'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
    claims_supported: ['sub', 'aud', 'iss', 'iat', 'exp', 'org_id', 'project_id', 'principal_kind', 'principal_id']
  }
}

export function jsonWebKeySet() {
  return { keys: [signingKey().jwk] }
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

export async function mintOidcToken(request: Request, nowMs = Date.now()) {
  const caller = await requireDesktopCaller(request)
  const input = await readJsonBody(request, MintSchema)
  const key = signingKey()
  const iat = Math.floor(nowMs / 1000)
  const claims = {
    iss: oidcIssuer(request),
    aud: input.audience ?? DEFAULT_AUDIENCE,
    sub: `org:${caller.activeOrgId}:project:${input.projectId}:principal:${input.principalKind}:${input.principalId}`,
    org_id: caller.activeOrgId,
    project_id: input.projectId,
    principal_kind: input.principalKind,
    principal_id: input.principalId,
    iat,
    exp: iat + (input.ttlSeconds ?? DEFAULT_TTL_SECONDS)
  }
  const signingInput = `${encode({ alg: 'RS256', typ: 'JWT', kid: key.jwk.kid })}.${encode(claims)}`
  const signature = sign('RSA-SHA256', Buffer.from(signingInput), key.privateKey).toString('base64url')
  return { token: `${signingInput}.${signature}`, expiresAt: new Date(claims.exp * 1000).toISOString() }
}
