import { z } from 'zod'
import { isAllowedRedirectUri, isKnownDesktopClient } from './desktop-clients'

export const PKCE_CHALLENGE = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
// Phones sign in through the server sign-in page too (topo-mobile).
export const MACHINE_PLATFORM = z.enum(['macos', 'linux', 'windows', 'ios', 'android'])
const OPAQUE_PARAM = z.string().min(1).max(512)

const AuthorizeParams = z.object({
  client_id: z.string().min(1).max(128),
  response_type: z.literal('code'),
  redirect_uri: z.string().min(1).max(2048),
  scope: z.string().max(512).default(''),
  nonce: OPAQUE_PARAM,
  state: OPAQUE_PARAM,
  code_challenge: PKCE_CHALLENGE,
  code_challenge_method: z.literal('S256'),
  local_profile_id: z.string().min(1).max(256),
  domain_hint: z.string().max(256).optional(),
  machine_label: z.string().max(256).optional(),
  machine_platform: MACHINE_PLATFORM.optional(),
  sign_in_from: z.enum(['desktop', 'terminal', 'phone']).optional()
})

export type AuthorizeRequest = z.infer<typeof AuthorizeParams>

export type AuthorizeRequestCheck =
  /** Nowhere safe to send the person back to: show the error here. */
  | { kind: 'unsafe'; reason: 'unknown_client' | 'invalid_redirect_uri' }
  /** The redirect is ours to use, so the desktop hears of the bad request. */
  | { kind: 'invalid'; redirectUri: string; state: string | null }
  | { kind: 'valid'; request: AuthorizeRequest }

function single(params: URLSearchParams): Record<string, string> {
  const record: Record<string, string> = {}
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key)
    if (values.length === 1 && values[0] !== undefined) {
      record[key] = values[0]
    }
  }
  return record
}

export function checkAuthorizeRequest(params: URLSearchParams, origin: string): AuthorizeRequestCheck {
  const clientId = params.get('client_id') ?? ''
  if (!isKnownDesktopClient(clientId)) {
    return { kind: 'unsafe', reason: 'unknown_client' }
  }
  const redirectUri = params.get('redirect_uri') ?? ''
  if (params.getAll('redirect_uri').length !== 1 || !isAllowedRedirectUri(redirectUri, origin)) {
    return { kind: 'unsafe', reason: 'invalid_redirect_uri' }
  }
  const parsed = AuthorizeParams.safeParse(single(params))
  if (!parsed.success) {
    return { kind: 'invalid', redirectUri, state: params.get('state') }
  }
  return { kind: 'valid', request: parsed.data }
}

export function authorizeRequestQuery(request: AuthorizeRequest): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(request)) {
    if (typeof value === 'string') {
      query.set(key, value)
    }
  }
  return query.toString()
}

/** The desktop's callback with the outcome; `state` always goes back so it can match the reply. */
export function authorizeRedirect(
  redirectUri: string,
  outcome: { code: string } | { error: string },
  state: string | null
): string {
  const url = new URL(redirectUri)
  if ('code' in outcome) {
    url.searchParams.set('code', outcome.code)
  } else {
    url.searchParams.set('error', outcome.error)
  }
  if (state !== null) {
    url.searchParams.set('state', state)
  }
  return url.toString()
}
