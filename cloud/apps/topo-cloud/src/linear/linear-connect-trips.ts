// "Connect Linear" in one browser trip: the person signs in to Linear (PKCE, actor=user), an admin
// whose workspace lacks Topo installs the app (actor=app) on the way, and the trip hands the Topo
// that started it a one-time result to redeem.
import {
  ConnectorConnectRedeemRequestSchema,
  ConnectorConnectStartRequestSchema,
  type ConnectorConnectRedeem
} from '@topo-cloud/connector-contract'
import { base64UrlSha256, hashToken, sealWithKey, unsealWithKey } from '../auth/opaque-tokens'
import { requireConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { redirectTo } from '../http/page-redirects'
import type { LinearConfig } from './linear-config'
import {
  authorizeUrl,
  LINEAR_APP_SCOPES,
  randomCode,
  toTrip,
  TRIP_TTL_MS,
  tripContext,
  type Answer
} from './linear-connect-trip-records'
import { linkLinearUser } from './linear-user-links'

/** POST /v1/connector/linear/connect: a new trip for the caller's account; an earlier one is void. */
export async function startLinearConnect(
  config: LinearConfig,
  request: Request,
  now = Date.now()
): Promise<{ authorizeUrl: string }> {
  const caller = await requireConnectorCaller(request)
  const start = await readJsonBody(request, ConnectorConnectStartRequestSchema)
  const state = randomCode()
  const stateHash = hashToken(state)
  const verifier = randomCode()
  const db = await getDatabase()
  await db.batch(
    [
      {
        sql: 'DELETE FROM linear_connect_trips WHERE expires_at <= ? OR (user_id = ? AND redeemed_at IS NULL)',
        args: [now, caller.userId]
      },
      {
        sql: `INSERT INTO linear_connect_trips (state_hash, user_id, stage, verifier_sealed, loopback_port,
                loopback_nonce, login_key, switch_account, created_at, expires_at)
              VALUES (?, ?, 'sign_in', ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          stateHash,
          caller.userId,
          sealWithKey(config.sealingKey, verifier, tripContext(stateHash)),
          start.loopbackPort ?? null,
          start.loopbackNonce ?? null,
          start.loginKey ?? null,
          start.switchAccount ? 1 : 0,
          now,
          now + TRIP_TTL_MS
        ]
      }
    ],
    'write'
  )
  return {
    authorizeUrl: authorizeUrl(config, request, state, {
      actor: 'user',
      // Only a Mac that keeps the person's login asks for write.
      scope: start.loginKey ? 'read,write' : 'read',
      challenge: base64UrlSha256(verifier),
      consent: start.switchAccount === true
    })
  }
}

/** GET /linear/install: the link a workspace admin follows to install Topo, from any account. */
export async function startLinearInstall(
  config: LinearConfig,
  request: Request,
  now = Date.now()
): Promise<Response> {
  const state = randomCode()
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO linear_connect_trips (state_hash, user_id, stage, switch_account, created_at, expires_at)
          VALUES (?, NULL, 'install', 0, ?, ?)`,
    args: [hashToken(state), now, now + TRIP_TTL_MS]
  })
  return redirectTo(
    authorizeUrl(config, request, state, { actor: 'app', scope: LINEAR_APP_SCOPES, consent: false })
  )
}

/** POST /v1/connector/linear/connect/redeem: links the caller's account to whom the trip proved. */
export async function redeemLinearConnect(
  config: LinearConfig,
  request: Request,
  now = Date.now()
): Promise<ConnectorConnectRedeem> {
  const caller = await requireConnectorCaller(request)
  const { result } = await readJsonBody(request, ConnectorConnectRedeemRequestSchema)
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: `SELECT * FROM linear_connect_trips WHERE result_hash = ? AND redeemed_at IS NULL AND expires_at > ?`,
      args: [hashToken(result), now]
    })
  ).rows[0]
  if (!row) {
    throw new HttpError(409, 'expired')
  }
  if (row.user_id !== caller.userId) {
    throw new HttpError(409, 'wrong_account')
  }
  const spent = await db.execute({
    sql: 'UPDATE linear_connect_trips SET redeemed_at = ? WHERE state_hash = ? AND redeemed_at IS NULL',
    args: [now, String(row.state_hash)]
  })
  const sealed = typeof row.answer_sealed === 'string' ? row.answer_sealed : null
  const opened =
    sealed && unsealWithKey(config.sealingKey, sealed, tripContext(String(row.state_hash)))
  if (spent.rowsAffected === 0 || !opened) {
    throw new HttpError(409, 'expired')
  }
  const answer = JSON.parse(opened) as Answer
  if ('error' in answer) {
    throw new HttpError(409, answer.error)
  }
  const identity = toTrip(config, row).identity!
  await linkLinearUser(
    {
      userId: caller.userId,
      workspaceId: identity.workspace.id,
      linearUserId: identity.userId,
      name: identity.name,
      handle: identity.handle,
      email: identity.email ?? null
    },
    now
  )
  return answer
}
