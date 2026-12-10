// Sign in with Slack (OpenID Connect) in one browser trip: links the Topo account to the Slack person
// it proves, which makes them the owner of the account's bots in that workspace. Installs nothing.
import { randomBytes } from 'node:crypto'
import {
  CONNECTOR_CONNECT_LOOPBACK_PATH,
  ConnectorConnectRedeemRequestSchema,
  ConnectorConnectStartRequestSchema,
  type ConnectorConnectRedeem,
  type ConnectorLink
} from '@topo-cloud/connector-contract'
import { hashToken } from '../auth/opaque-tokens'
import { requireConnectorCaller, type ConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { publicOrigin } from '../http/public-origin'
import { slackSignInApp, slackWebBase } from './slack-config'
import { slackResultPage } from './slack-result-page'
import { slackApi, slackObject, slackString } from './slack-web-api'

const TRIP_TTL_MS = 10 * 60_000
const code = () => randomBytes(32).toString('base64url')
const callbackUrl = (origin: string) => `${origin}/v1/slack/connect/callback`

/** Without the Sign in with Slack app the routes answer a bare 404, which the desktop reads as off. */
export const bareNotFound = () => new Response(null, { status: 404 })

function requireSignInApp() {
  const app = slackSignInApp()
  if (!app) {
    throw new HttpError(503, 'slack_unavailable')
  }
  return app
}

/** POST /v1/connector/slack/connect → {authorizeUrl}; a new start voids the account's earlier one. */
export async function startSlackConnect(request: Request, now = Date.now()) {
  const app = requireSignInApp()
  const caller = await requireConnectorCaller(request)
  const start = await readJsonBody(request, ConnectorConnectStartRequestSchema)
  const state = code()
  const nonce = code()
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO slack_connect_trips (user_id, state_hash, nonce, loopback_port, loopback_nonce,
            result_hash, identity_json, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)
          ON CONFLICT(user_id) DO UPDATE SET state_hash = excluded.state_hash, nonce = excluded.nonce,
            loopback_port = excluded.loopback_port, loopback_nonce = excluded.loopback_nonce,
            result_hash = NULL, identity_json = NULL, created_at = excluded.created_at,
            expires_at = excluded.expires_at`,
    args: [
      caller.userId,
      hashToken(state),
      nonce,
      start.loopbackPort ?? null,
      start.loopbackNonce ?? null,
      now,
      now + TRIP_TTL_MS
    ]
  })
  const url = new URL(`${slackWebBase()}/openid/connect/authorize`)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', 'openid profile email')
  url.searchParams.set('client_id', app.clientId)
  url.searchParams.set('state', state)
  url.searchParams.set('nonce', nonce)
  url.searchParams.set('redirect_uri', callbackUrl(publicOrigin(request)))
  return { authorizeUrl: url.toString() }
}

function idTokenClaims(idToken: string | undefined): Record<string, unknown> {
  try {
    return JSON.parse(
      Buffer.from(idToken?.split('.')[1] ?? '', 'base64url').toString('utf8')
    ) as Record<string, unknown>
  } catch {
    return {}
  }
}

/** GET /v1/slack/connect/callback: Slack's redirect; hands the result to the Topo that started it. */
export async function slackConnectCallback(request: Request, now = Date.now()): Promise<Response> {
  const app = slackSignInApp()
  if (!app) {
    return bareNotFound()
  }
  const url = new URL(request.url)
  const state = url.searchParams.get('state') ?? ''
  const db = await getDatabase()
  const trip = state
    ? (
        await db.execute({
          sql: 'SELECT * FROM slack_connect_trips WHERE state_hash = ? AND expires_at > ? AND result_hash IS NULL',
          args: [hashToken(state), now]
        })
      ).rows[0]
    : undefined
  const authCode = url.searchParams.get('code')
  if (!trip || !authCode) {
    return slackResultPage('Sign-in expired', 'Start again from Topo.', 400)
  }
  let claims: Record<string, unknown>
  try {
    const token = await slackApi('openid.connect.token', {
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code: authCode,
      redirect_uri: callbackUrl(publicOrigin(request))
    })
    claims = idTokenClaims(slackString(token.id_token))
    const accessToken = slackString(token.access_token)
    if (accessToken) {
      claims = {
        ...claims,
        ...slackObject(await slackApi('openid.connect.userInfo', {}, accessToken))
      }
    }
  } catch {
    return slackResultPage(
      'Sign-in failed',
      'Slack did not confirm who you are. Try again from Topo.',
      502
    )
  }
  const userId = slackString(claims['https://slack.com/user_id']) ?? slackString(claims.sub)
  const teamId = slackString(claims['https://slack.com/team_id'])
  const nonce = slackString(claims.nonce)
  if (!userId || !teamId || (nonce !== undefined && nonce !== String(trip.nonce))) {
    return slackResultPage(
      'Sign-in failed',
      'Slack did not confirm who you are. Try again from Topo.',
      400
    )
  }
  const result = code()
  const identity = {
    userId,
    teamId,
    name: slackString(claims.name) ?? userId,
    email: slackString(claims.email),
    teamName: slackString(claims['https://slack.com/team_name']) ?? teamId
  }
  await db.execute({
    sql: 'UPDATE slack_connect_trips SET result_hash = ?, identity_json = ? WHERE user_id = ?',
    args: [hashToken(result), JSON.stringify(identity), String(trip.user_id)]
  })
  if (trip.loopback_port !== null && typeof trip.loopback_nonce === 'string') {
    const done = new URL(
      `http://127.0.0.1:${Number(trip.loopback_port)}${CONNECTOR_CONNECT_LOOPBACK_PATH}`
    )
    done.searchParams.set('r', result)
    done.searchParams.set('n', trip.loopback_nonce)
    return new Response(null, {
      status: 302,
      headers: { location: done.toString(), 'cache-control': 'no-store' }
    })
  }
  return slackResultPage('Signed in with Slack', 'Go back to Topo to finish.', 200, {
    href: `orca://slack/link?t=${result}`,
    label: 'Open Topo'
  })
}

/** POST /v1/connector/slack/connect/redeem: links the person the trip proved, spending its result. */
export async function redeemSlackConnect(
  request: Request,
  now = Date.now()
): Promise<ConnectorConnectRedeem> {
  requireSignInApp()
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(request, ConnectorConnectRedeemRequestSchema)
  const db = await getDatabase()
  const trip = (
    await db.execute({
      sql: 'SELECT * FROM slack_connect_trips WHERE result_hash = ?',
      args: [hashToken(body.result)]
    })
  ).rows[0]
  if (!trip || Number(trip.expires_at) <= now) {
    throw new HttpError(409, 'expired')
  }
  if (String(trip.user_id) !== caller.userId) {
    throw new HttpError(409, 'wrong_account')
  }
  const identity = JSON.parse(String(trip.identity_json)) as {
    userId: string
    teamId: string
    name: string
    email?: string
    teamName: string
  }
  await db.batch(
    [
      { sql: 'DELETE FROM slack_connect_trips WHERE user_id = ?', args: [caller.userId] },
      {
        sql: `INSERT INTO slack_links (user_id, team_id, slack_user_id, name, team_name, linked_at)
              VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT DO UPDATE SET name = excluded.name, team_name = excluded.team_name`,
        args: [
          caller.userId,
          identity.teamId,
          identity.userId,
          identity.name,
          identity.teamName,
          now
        ]
      }
    ],
    'write'
  )
  return {
    identity: {
      userId: identity.userId,
      name: identity.name,
      handle: identity.name,
      ...(identity.email ? { email: identity.email } : {})
    },
    workspace: { id: identity.teamId, name: identity.teamName, urlKey: '' },
    install: 'none'
  }
}

/** The account's linked Slack people, oldest first. */
export async function listSlackLinks(caller: ConnectorCaller): Promise<ConnectorLink[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: 'SELECT * FROM slack_links WHERE user_id = ? ORDER BY linked_at',
      args: [caller.userId]
    })
  ).rows
  return rows.map((row) => ({
    source: 'slack',
    workspaceId: String(row.team_id),
    workspaceName: String(row.team_name),
    userId: String(row.slack_user_id),
    name: String(row.name),
    linkedAt: Number(row.linked_at)
  }))
}

export async function unlinkSlack(
  caller: ConnectorCaller,
  teamId: string,
  userId: string
): Promise<boolean> {
  const db = await getDatabase()
  const removed = await db.execute({
    sql: 'DELETE FROM slack_links WHERE user_id = ? AND team_id = ? AND slack_user_id = ?',
    args: [caller.userId, teamId, userId]
  })
  return removed.rowsAffected > 0
}
