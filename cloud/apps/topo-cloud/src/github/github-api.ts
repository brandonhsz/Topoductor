// GitHub's REST API as the Topo app: an RS256 app JWT, installation tokens (cached until shortly
// before they expire) and user-to-server tokens from the web flow. Plain fetch, read at call time.
import { createPrivateKey, sign } from 'node:crypto'
import type { GitHubAppConfig } from './github-app-config'

export type GitHubAnswer<T = unknown> = { status: number; ok: boolean; json: T }

/** GitHub refused or couldn't be reached; `status` 0 for a network failure. */
export class GitHubApiError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly body: unknown = null
  ) {
    super(`GitHub ${path} answered ${status}`)
  }
}

const base64Url = (value: Buffer | string) => Buffer.from(value).toString('base64url')

/** The app's JWT: issued a minute back for clock drift, good for 9 minutes (GitHub caps it at 10). */
export function appJwt(config: GitHubAppConfig, now = Date.now()): string {
  const seconds = Math.floor(now / 1000)
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = base64Url(
    JSON.stringify({ iat: seconds - 60, exp: seconds + 9 * 60, iss: config.clientId })
  )
  const signature = sign(
    'RSA-SHA256',
    Buffer.from(`${header}.${payload}`),
    createPrivateKey(config.privateKey)
  )
  return `${header}.${payload}.${base64Url(signature)}`
}

/** One REST call; any status comes back, a network failure is status 0. */
export async function githubRequest<T = unknown>(
  config: GitHubAppConfig,
  token: string,
  method: string,
  path: string,
  body?: unknown
): Promise<GitHubAnswer<T>> {
  let response: Response
  try {
    response = await fetch(`${config.apiUrl}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        // No token: GitHub's public, unauthenticated reads.
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        'x-github-api-version': '2022-11-28',
        'user-agent': 'topo-cloud',
        ...(body === undefined ? {} : { 'content-type': 'application/json' })
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000)
    })
  } catch {
    return { status: 0, ok: false, json: null as T }
  }
  const text = await response.text()
  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  return { status: response.status, ok: response.ok, json: json as T }
}

/** As githubRequest, throwing GitHubApiError on anything but 2xx. */
export async function githubCall<T = unknown>(
  config: GitHubAppConfig,
  token: string,
  method: string,
  path: string,
  body?: unknown
): Promise<T> {
  const answer = await githubRequest<T>(config, token, method, path, body)
  if (!answer.ok) {
    throw new GitHubApiError(answer.status, path, answer.json)
  }
  return answer.json
}

// Installation tokens live an hour; one is used while more than five minutes remain.
const TOKEN_MARGIN_MS = 5 * 60_000
const installationTokens = new Map<string, { token: string; expiresAt: number }>()

export async function installationToken(
  config: GitHubAppConfig,
  installationId: string,
  now = Date.now()
): Promise<string> {
  const cached = installationTokens.get(installationId)
  if (cached && cached.expiresAt - TOKEN_MARGIN_MS > now) {
    return cached.token
  }
  const minted = await githubCall<{ token: string; expires_at: string }>(
    config,
    appJwt(config, now),
    'POST',
    `/app/installations/${encodeURIComponent(installationId)}/access_tokens`
  )
  installationTokens.set(installationId, {
    token: minted.token,
    expiresAt: Date.parse(minted.expires_at) || now + 60 * 60_000
  })
  return minted.token
}

/** Forgets cached installation tokens (an uninstall, or a test starting over). */
export function forgetInstallationTokens(installationId?: string): void {
  if (installationId === undefined) {
    installationTokens.clear()
  } else {
    installationTokens.delete(installationId)
  }
}

/** A user's tokens from the web flow; the expiries are absent when the app's tokens don't expire. */
export type GitHubUserTokens = {
  accessToken: string
  accessExpiresAt: number | null
  refreshToken: string | null
  refreshExpiresAt: number | null
}

type OAuthTokenAnswer = {
  access_token?: string
  expires_in?: number
  refresh_token?: string
  refresh_token_expires_in?: number
  error?: string
}

async function oauthToken(
  config: GitHubAppConfig,
  fields: Record<string, string>,
  now: number
): Promise<GitHubUserTokens | null> {
  let answer: OAuthTokenAnswer
  try {
    const response = await fetch(`${config.webUrl}/login/oauth/access_token`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'user-agent': 'topo-cloud'
      },
      body: JSON.stringify({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        ...fields
      }),
      signal: AbortSignal.timeout(15_000)
    })
    answer = (await response.json()) as OAuthTokenAnswer
  } catch {
    return null
  }
  if (!answer.access_token) {
    return null
  }
  return {
    accessToken: answer.access_token,
    accessExpiresAt: answer.expires_in ? now + answer.expires_in * 1000 : null,
    refreshToken: answer.refresh_token ?? null,
    refreshExpiresAt: answer.refresh_token_expires_in
      ? now + answer.refresh_token_expires_in * 1000
      : null
  }
}

/** The web flow's code for the user's tokens; null when GitHub refuses it. */
export function exchangeUserCode(
  config: GitHubAppConfig,
  code: string,
  redirectUri: string,
  codeVerifier: string,
  now = Date.now()
): Promise<GitHubUserTokens | null> {
  return oauthToken(config, { code, redirect_uri: redirectUri, code_verifier: codeVerifier }, now)
}

export function refreshUserTokens(
  config: GitHubAppConfig,
  refreshToken: string,
  now = Date.now()
): Promise<GitHubUserTokens | null> {
  return oauthToken(config, { grant_type: 'refresh_token', refresh_token: refreshToken }, now)
}

export type GitHubUser = { id: number; login: string; name: string | null; email?: string | null }
