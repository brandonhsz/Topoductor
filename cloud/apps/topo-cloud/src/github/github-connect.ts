// Connecting GitHub in one browser trip (connect-messages.ts): POST /github/connect starts it, GitHub's
// sign-in (and, to add access, its install page) comes back to /v1/github/callback, which hands the
// trip's one-time result to the Topo that started it; POST /github/connect/redeem links whom it proved.
import { createHash, randomBytes } from 'node:crypto'
import {
  ConnectorConnectRedeemRequestSchema,
  ConnectorConnectStartRequestSchema,
  CONNECTOR_CONNECT_LOOPBACK_PATH,
  GITHUB_LOGIN_PATTERN,
  type ConnectorConnectInstallOutcome,
  type ConnectorConnectRedeem
} from '@topo-cloud/connector-contract'
import type { Row } from '@libsql/client'
import { hashToken } from '../auth/opaque-tokens'
import { requireConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { redirectTo } from '../http/page-redirects'
import { publicOrigin } from '../http/public-origin'
import { sealWithKey, unsealWithKey } from '../auth/opaque-tokens'
import {
  exchangeUserCode,
  githubCall,
  githubRequest,
  appJwt,
  type GitHubUser,
  type GitHubUserTokens
} from './github-api'
import type { GitHubAppConfig } from './github-app-config'
import { saveInstallation, type GitHubInstallationPayload } from './github-installations'
import { saveGitHubLink, sealUserTokens } from './github-links'

// The trip, sign-in and install included; then its result waits this long to be redeemed.
const TRIP_TTL_MS = 20 * 60_000
const RESULT_TTL_MS = 10 * 60_000
export const GITHUB_CALLBACK_PATH = '/v1/github/callback'
export const GITHUB_CONNECTED_PAGE = '/github/connected'

type TripIdentity = { userId: string; login: string; name: string; email?: string }

type Trip = {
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

function toTrip(row: Row): Trip {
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

const TRIP_TOKENS_CONTEXT = (stateHash: string) => `github-trip-tokens:${stateHash}`
const randomCode = () => randomBytes(32).toString('base64url')

/** POST /v1/connector/github/connect → { authorizeUrl }. */
export async function startGitHubConnect(
  config: GitHubAppConfig,
  request: Request,
  now = Date.now()
) {
  const caller = await requireConnectorCaller(request)
  const start = await readJsonBody(request, ConnectorConnectStartRequestSchema)
  const workspace = start.addAccess?.workspace
  if (workspace !== undefined && !GITHUB_LOGIN_PATTERN.test(workspace)) {
    throw new HttpError(400, 'invalid_request')
  }
  const state = randomCode()
  const codeVerifier = randomCode()
  const db = await getDatabase()
  await db.batch(
    [
      {
        sql: `UPDATE github_connect_trips SET voided_at = ?
              WHERE user_id = ? AND voided_at IS NULL AND redeemed_at IS NULL`,
        args: [now, caller.userId]
      },
      { sql: 'DELETE FROM github_connect_trips WHERE expires_at < ?', args: [now - TRIP_TTL_MS] },
      {
        sql: `INSERT INTO github_connect_trips (state_hash, user_id, code_verifier, loopback_port,
                loopback_nonce, switch_account, add_access, add_access_workspace, phase, created_at, expires_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'authorizing', ?, ?)`,
        args: [
          hashToken(state),
          caller.userId,
          codeVerifier,
          start.loopbackPort ?? null,
          start.loopbackNonce ?? null,
          start.switchAccount ? 1 : 0,
          start.addAccess ? 1 : 0,
          workspace ?? null,
          now,
          now + TRIP_TTL_MS
        ]
      }
    ],
    'write'
  )
  const authorize = new URL(`${config.webUrl}/login/oauth/authorize`)
  authorize.searchParams.set('client_id', config.clientId)
  authorize.searchParams.set('redirect_uri', `${publicOrigin(request)}${GITHUB_CALLBACK_PATH}`)
  authorize.searchParams.set('state', state)
  authorize.searchParams.set(
    'code_challenge',
    createHash('sha256').update(codeVerifier).digest('base64url')
  )
  authorize.searchParams.set('code_challenge_method', 'S256')
  if (start.switchAccount) {
    authorize.searchParams.set('prompt', 'select_account')
  }
  return { authorizeUrl: authorize.toString() }
}

async function readTrip(stateHash: string): Promise<Trip | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM github_connect_trips WHERE state_hash = ?',
      args: [stateHash]
    })
  ).rows[0]
  return row ? toTrip(row) : null
}

const usable = (trip: Trip | null, now: number): trip is Trip =>
  trip !== null && !trip.voided && !trip.redeemed && trip.phase !== 'done' && trip.expiresAt > now

function connectedPage(request: Request, params: Record<string, string>): Response {
  const url = new URL(GITHUB_CONNECTED_PAGE, publicOrigin(request))
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value)
  }
  return redirectTo(url.toString())
}

/** Ends the trip with its install outcome: the result goes to the Topo's loopback, or to "Open Topo". */
async function finishTrip(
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

async function userInstallations(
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

// An install's own outcome, as GitHub's setup_action says it.
function installOutcomeOf(setupAction: string | null): ConnectorConnectInstallOutcome {
  return setupAction === 'request' ? 'requested' : setupAction ? 'installed' : 'none'
}

/**
 * GET /v1/github/callback: GitHub's sign-in (code + state), and the end of an install (setup_action,
 * installation_id; with "Request user authorization during installation", a code as well).
 */
export async function gitHubCallback(
  config: GitHubAppConfig,
  request: Request,
  now = Date.now()
): Promise<Response> {
  const params = new URL(request.url).searchParams
  const state = params.get('state')
  const code = params.get('code')
  const setupAction = params.get('setup_action')
  const installationId = params.get('installation_id')
  if (installationId && /^\d{1,20}$/.test(installationId)) {
    const installed = await githubRequest<GitHubInstallationPayload>(
      config,
      appJwt(config, now),
      'GET',
      `/app/installations/${installationId}`
    )
    if (installed.ok) {
      await saveInstallation(installed.json, now)
    }
  }
  const trip = state ? await readTrip(hashToken(state)) : null
  if (!usable(trip, now)) {
    // An install begun on GitHub itself, or from a state page's install link: nothing to hand back.
    return connectedPage(request, setupAction ? { installed: '1' } : { error: 'expired' })
  }
  if (params.get('error')) {
    return connectedPage(request, { error: 'cancelled' })
  }
  if (trip.phase === 'installing') {
    return finishTrip(request, trip, installOutcomeOf(setupAction), now)
  }
  if (!code) {
    return connectedPage(request, { error: 'expired' })
  }
  const tokens = await exchangeUserCode(
    config,
    code,
    `${publicOrigin(request)}${GITHUB_CALLBACK_PATH}`,
    trip.codeVerifier,
    now
  )
  if (!tokens) {
    return connectedPage(request, { error: 'unavailable' })
  }
  const user = await githubCall<GitHubUser>(config, tokens.accessToken, 'GET', '/user')
  const identity: TripIdentity = {
    userId: String(user.id),
    login: user.login,
    name: user.name ?? '',
    ...(user.email ? { email: user.email } : {})
  }
  const installations = await userInstallations(config, tokens.accessToken)
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE github_connect_trips SET identity_json = ?, tokens_sealed = ? WHERE state_hash = ?`,
    args: [
      JSON.stringify(identity),
      sealWithKey(config.sealingKey, JSON.stringify(tokens), TRIP_TOKENS_CONTEXT(trip.stateHash)),
      trip.stateHash
    ]
  })
  const workspace = trip.addAccessWorkspace?.toLowerCase()
  const reachesWorkspace =
    workspace !== undefined &&
    installations.some((entry) => entry.account?.login.toLowerCase() === workspace)
  if (!trip.addAccess || reachesWorkspace) {
    return finishTrip(request, trip, installations.length > 0 ? 'installed' : 'none', now)
  }
  await db.execute({
    sql: `UPDATE github_connect_trips SET phase = 'installing' WHERE state_hash = ?`,
    args: [trip.stateHash]
  })
  const install = new URL(
    `${config.webUrl}/apps/${encodeURIComponent(config.slug)}/installations/new`
  )
  install.searchParams.set('state', state!)
  return redirectTo(install.toString())
}

/** POST /v1/connector/github/connect/redeem: links whom the trip proved, spending its result. */
export async function redeemGitHubConnect(
  config: GitHubAppConfig,
  request: Request,
  now = Date.now()
): Promise<ConnectorConnectRedeem> {
  const caller = await requireConnectorCaller(request)
  const { result } = await readJsonBody(request, ConnectorConnectRedeemRequestSchema)
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM github_connect_trips WHERE result_hash = ?',
      args: [hashToken(result)]
    })
  ).rows[0]
  const trip = row ? toTrip(row) : null
  if (!trip || trip.voided || trip.redeemed || trip.expiresAt <= now || !trip.identity) {
    throw new HttpError(409, 'expired')
  }
  if (trip.userId !== caller.userId) {
    throw new HttpError(409, 'wrong_account')
  }
  const spent = await db.execute({
    sql: `UPDATE github_connect_trips SET redeemed_at = ? WHERE state_hash = ? AND redeemed_at IS NULL`,
    args: [now, trip.stateHash]
  })
  if (spent.rowsAffected !== 1) {
    throw new HttpError(409, 'expired')
  }
  const opened =
    trip.tokensSealed &&
    unsealWithKey(config.sealingKey, trip.tokensSealed, TRIP_TOKENS_CONTEXT(trip.stateHash))
  const tokens = opened ? (JSON.parse(opened) as GitHubUserTokens) : null
  const identity = trip.identity
  const installations = tokens ? await userInstallations(config, tokens.accessToken) : []
  await saveGitHubLink(
    {
      userId: caller.userId,
      githubUserId: identity.userId,
      login: identity.login,
      name: identity.name,
      installations: installations.map((entry) => String(entry.id)),
      tokensSealed: tokens ? sealUserTokens(config, caller.userId, identity.userId, tokens) : null
    },
    now
  )
  await db.execute({
    sql: 'UPDATE github_connect_trips SET tokens_sealed = NULL WHERE state_hash = ?',
    args: [trip.stateHash]
  })
  return {
    identity: {
      userId: identity.userId,
      name: identity.name,
      handle: identity.login,
      ...(identity.email ? { email: identity.email } : {})
    },
    install: trip.installOutcome ?? 'none'
  }
}
