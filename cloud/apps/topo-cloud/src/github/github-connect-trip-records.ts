// A "Connect GitHub" trip's stored state: reading it back, its ending and the installations it reaches.
import { randomBytes } from 'node:crypto'
import {
  CONNECTOR_CONNECT_LOOPBACK_PATH,
  type ConnectorConnectInstallOutcome
} from '@topo-cloud/connector-contract'
import type { Row } from '@libsql/client'
import { hashToken } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { redirectTo } from '../http/page-redirects'
import { publicOrigin } from '../http/public-origin'
import { githubRequest } from './github-api'
import type { GitHubAppConfig } from './github-app-config'
import { saveInstallation, type GitHubInstallationPayload } from './github-installations'

// The trip, sign-in and install included; then its result waits this long to be redeemed.
export const TRIP_TTL_MS = 20 * 60_000
const RESULT_TTL_MS = 10 * 60_000
export const GITHUB_CALLBACK_PATH = '/v1/github/callback'
export const GITHUB_CONNECTED_PAGE = '/github/connected'

export type TripIdentity = { userId: string; login: string; name: string; email?: string }

export type Trip = {
  stateHash: string
  userId: string
  codeVerifier: string
  loopbackPort: number | null
  loopbackNonce: string | null
  addAccess: boolean
  addAccessWorkspace: string | null
  phase: 'authorizing' | 'installing' | 'done'
  identity: TripIdentity | null
  tokensSealed: string | null
  installOutcome: ConnectorConnectInstallOutcome | null
  expiresAt: number
  voided: boolean
  redeemed: boolean
}

export function toTrip(row: Row): Trip {
  return {
    stateHash: String(row.state_hash),
    userId: String(row.user_id),
    codeVerifier: String(row.code_verifier),
    loopbackPort: row.loopback_port === null ? null : Number(row.loopback_port),
    loopbackNonce: typeof row.loopback_nonce === 'string' ? row.loopback_nonce : null,
    addAccess: Number(row.add_access) === 1,
    addAccessWorkspace:
      typeof row.add_access_workspace === 'string' ? row.add_access_workspace : null,
    phase: String(row.phase) as Trip['phase'],
    identity:
      typeof row.identity_json === 'string'
        ? (JSON.parse(row.identity_json) as TripIdentity)
        : null,
    tokensSealed: typeof row.tokens_sealed === 'string' ? row.tokens_sealed : null,
    installOutcome:
      typeof row.install_outcome === 'string'
        ? (row.install_outcome as ConnectorConnectInstallOutcome)
        : null,
    expiresAt: Number(row.expires_at),
    voided: row.voided_at !== null,
    redeemed: row.redeemed_at !== null
  }
}

export const TRIP_TOKENS_CONTEXT = (stateHash: string) => `github-trip-tokens:${stateHash}`
export const randomCode = () => randomBytes(32).toString('base64url')

export async function readTrip(stateHash: string): Promise<Trip | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM github_connect_trips WHERE state_hash = ?',
      args: [stateHash]
    })
  ).rows[0]
  return row ? toTrip(row) : null
}

export const usable = (trip: Trip | null, now: number): trip is Trip =>
  trip !== null && !trip.voided && !trip.redeemed && trip.phase !== 'done' && trip.expiresAt > now

export function connectedPage(request: Request, params: Record<string, string>): Response {
  const url = new URL(GITHUB_CONNECTED_PAGE, publicOrigin(request))
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value)
  }
  return redirectTo(url.toString())
}

/** Ends the trip with its install outcome: the result goes to the Topo's loopback, or to "Open Topo". */
export async function finishTrip(
  request: Request,
  trip: Trip,
  install: ConnectorConnectInstallOutcome,
  now: number
): Promise<Response> {
  const result = randomCode()
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE github_connect_trips SET phase = 'done', install_outcome = ?, result_hash = ?, expires_at = ?
          WHERE state_hash = ?`,
    args: [install, hashToken(result), now + RESULT_TTL_MS, trip.stateHash]
  })
  if (trip.loopbackPort !== null && trip.loopbackNonce !== null) {
    const loopback = new URL(
      `http://127.0.0.1:${trip.loopbackPort}${CONNECTOR_CONNECT_LOOPBACK_PATH}`
    )
    loopback.searchParams.set('r', result)
    loopback.searchParams.set('n', trip.loopbackNonce)
    return redirectTo(loopback.toString())
  }
  return connectedPage(request, { t: result })
}

export async function userInstallations(
  config: GitHubAppConfig,
  token: string
): Promise<GitHubInstallationPayload[]> {
  const answer = await githubRequest<{ installations?: GitHubInstallationPayload[] }>(
    config,
    token,
    'GET',
    '/user/installations?per_page=100'
  )
  const installations = answer.ok ? (answer.json.installations ?? []) : []
  for (const installation of installations) {
    await saveInstallation(installation)
  }
  return installations
}
