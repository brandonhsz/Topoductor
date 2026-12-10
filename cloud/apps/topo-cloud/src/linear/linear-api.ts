// Linear's GraphQL API and OAuth token endpoint, as this cloud calls them.
import { HttpError } from '../http/json-endpoint'
import {
  LINEAR_GRAPHQL_URL,
  LINEAR_REVOKE_URL,
  LINEAR_TOKEN_URL,
  type LinearConfig
} from './linear-config'

const LINEAR_TIMEOUT_MS = 10_000

/** Linear refused the token (revoked, or the app was uninstalled). */
export class LinearAuthError extends Error {}

/** Linear answered with errors, or not at all: the desktop's `linear_unavailable`. */
function unavailable(detail: string): HttpError {
  console.warn(`[linear] ${detail}`)
  return new HttpError(502, 'linear_unavailable')
}

export async function linearGraphql<T>(
  accessToken: string,
  query: string,
  variables: Record<string, unknown> = {}
): Promise<T> {
  let response: Response
  try {
    response = await fetch(LINEAR_GRAPHQL_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(LINEAR_TIMEOUT_MS)
    })
  } catch (error) {
    throw unavailable(`GraphQL unreachable: ${String(error)}`)
  }
  if (response.status === 401) {
    throw new LinearAuthError('Linear refused the token')
  }
  if (response.status === 429) {
    throw new HttpError(429, 'rate_limited')
  }
  const body = (await response.json().catch(() => null)) as {
    data?: T
    errors?: { message?: string; extensions?: { code?: string } }[]
  } | null
  const errors = body?.errors ?? []
  if (errors.some((error) => error.extensions?.code === 'AUTHENTICATION_ERROR')) {
    throw new LinearAuthError('Linear refused the token')
  }
  if (errors.some((error) => error.extensions?.code === 'RATELIMITED')) {
    throw new HttpError(429, 'rate_limited')
  }
  if (!response.ok || !body?.data || errors.length > 0) {
    throw unavailable(`GraphQL ${response.status}: ${errors.map((e) => e.message).join('; ')}`)
  }
  return body.data
}

/** A token pair as Linear grants it; expiresAt in epoch ms. */
export type LinearTokens = {
  accessToken: string
  refreshToken: string
  expiresAt: number
  scope: string
}

type TokenAnswer = {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  scope?: string | string[]
}

async function tokenRequest(form: Record<string, string>, now: number): Promise<LinearTokens> {
  let response: Response
  try {
    response = await fetch(LINEAR_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(LINEAR_TIMEOUT_MS)
    })
  } catch (error) {
    throw unavailable(`token endpoint unreachable: ${String(error)}`)
  }
  const answer = (await response.json().catch(() => ({}))) as TokenAnswer
  if (response.status === 400 || response.status === 401) {
    throw new LinearAuthError('Linear refused the grant')
  }
  if (!response.ok || !answer.access_token || !answer.refresh_token) {
    throw unavailable(`token endpoint ${response.status}`)
  }
  return {
    accessToken: answer.access_token,
    refreshToken: answer.refresh_token,
    expiresAt: now + (answer.expires_in ?? 86_400) * 1000,
    scope: Array.isArray(answer.scope) ? answer.scope.join(',') : (answer.scope ?? '')
  }
}

/** A person's sign-in (PKCE, no secret): its refresh token then works with the client id alone. */
export function exchangePkceCode(
  config: LinearConfig,
  input: { code: string; verifier: string; redirectUri: string },
  now = Date.now()
): Promise<LinearTokens> {
  return tokenRequest(
    {
      grant_type: 'authorization_code',
      code: input.code,
      code_verifier: input.verifier,
      redirect_uri: input.redirectUri,
      client_id: config.clientId
    },
    now
  )
}

/** The app's install (actor=app), exchanged with the client secret. */
export function exchangeAppCode(
  config: LinearConfig,
  input: { code: string; redirectUri: string },
  now = Date.now()
): Promise<LinearTokens> {
  return tokenRequest(
    {
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: config.clientId,
      client_secret: config.clientSecret
    },
    now
  )
}

export function refreshAppTokens(
  config: LinearConfig,
  refreshToken: string,
  now = Date.now()
): Promise<LinearTokens> {
  return tokenRequest(
    {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: config.clientId,
      client_secret: config.clientSecret
    },
    now
  )
}

/** Best effort: a sign-in used only to learn who someone is isn't kept. */
export async function revokeLinearToken(accessToken: string): Promise<void> {
  try {
    await fetch(LINEAR_REVOKE_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(LINEAR_TIMEOUT_MS)
    })
  } catch {
    // Linear expires it on its own.
  }
}
