// Connecting GitHub in one browser trip (connect-messages.ts): POST /github/connect starts it, GitHub's
// sign-in (and, to add access, its install page) comes back to /v1/github/callback, which hands the
// trip's one-time result to the Topo that started it; POST /github/connect/redeem links whom it proved.
import { createHash } from 'node:crypto'
import {
  ConnectorConnectRedeemRequestSchema,
  ConnectorConnectStartRequestSchema,
  GITHUB_LOGIN_PATTERN,
  type ConnectorConnectRedeem
} from '@topo-cloud/connector-contract'
import { hashToken, unsealWithKey } from '../auth/opaque-tokens'
import { requireConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { publicOrigin } from '../http/public-origin'
import type { GitHubUserTokens } from './github-api'
import type { GitHubAppConfig } from './github-app-config'
import {
  GITHUB_CALLBACK_PATH,
  randomCode,
  toTrip,
  TRIP_TOKENS_CONTEXT,
  TRIP_TTL_MS,
  userInstallations
} from './github-connect-trip-records'
import { saveGitHubLink, sealUserTokens } from './github-links'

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
