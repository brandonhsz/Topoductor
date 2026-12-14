// Each account's Slack app configuration grant per workspace: the refresh token a person pastes is
// spent at once (tooling.tokens.rotate) and only its rotation is kept, sealed, and rotated again
// before its 12-hour access token runs out.
import { ConnectorSlackGrantRequestSchema } from '@topo-cloud/connector-contract'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, noContent, readJsonBody } from '../http/json-endpoint'
import { requireConnectorCaller } from '../connector/connector-tokens'
import { requireSlackSealingKey } from './slack-config'
import { sealSlackSecret, unsealSlackSecret } from './slack-sealing'
import { slackApi, SlackApiError, slackString } from './slack-web-api'

// Rotated this long before Slack's expiry, so a call never holds a token about to lapse.
const ROTATE_AHEAD_MS = 10 * 60_000

export type SlackGrant = {
  userId: string
  teamId: string
  slackUserId: string
  accessToken: string
}

const accessContext = (userId: string, teamId: string) => `grant-access\0${userId}\0${teamId}`
const refreshContext = (userId: string, teamId: string) => `grant-refresh\0${userId}\0${teamId}`

type Rotation = { token: string; refreshToken: string; teamId: string; userId: string; exp: number }

async function rotate(refreshToken: string): Promise<Rotation> {
  try {
    const answer = await slackApi('tooling.tokens.rotate', { refresh_token: refreshToken })
    const token = slackString(answer.token)
    const next = slackString(answer.refresh_token)
    const teamId = slackString(answer.team_id)
    const userId = slackString(answer.user_id)
    if (!token || !next || !teamId || !userId) {
      throw new HttpError(503, 'slack_unavailable')
    }
    const exp = typeof answer.exp === 'number' ? answer.exp * 1000 : Date.now() + 12 * 3_600_000
    return { token, refreshToken: next, teamId, userId, exp }
  } catch (error) {
    if (error instanceof SlackApiError) {
      throw new HttpError(409, 'grant_expired')
    }
    throw error
  }
}

async function storeRotation(userId: string, rotation: Rotation, now: number): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO slack_grants (user_id, team_id, slack_user_id, access_sealed, refresh_sealed,
            access_expires_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_id, team_id) DO UPDATE SET slack_user_id = excluded.slack_user_id,
            access_sealed = excluded.access_sealed, refresh_sealed = excluded.refresh_sealed,
            access_expires_at = excluded.access_expires_at, updated_at = excluded.updated_at`,
    args: [
      userId,
      rotation.teamId,
      rotation.userId,
      sealSlackSecret(rotation.token, accessContext(userId, rotation.teamId)),
      sealSlackSecret(rotation.refreshToken, refreshContext(userId, rotation.teamId)),
      rotation.exp,
      now,
      now
    ]
  })
}

/** POST /v1/connector/slack/grants → {teamId}. */
export async function saveSlackGrant(request: Request, now = Date.now()) {
  requireSlackSealingKey()
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(request, ConnectorSlackGrantRequestSchema)
  const rotation = await rotate(body.refreshToken)
  await storeRotation(caller.userId, rotation, now)
  return { teamId: rotation.teamId }
}

/** DELETE /v1/connector/slack/grants/:teamId → 204, whether or not one was kept. */
export async function forgetSlackGrant(
  request: Request,
  context: { params: Promise<{ teamId: string }> }
): Promise<Response> {
  requireSlackSealingKey()
  const caller = await requireConnectorCaller(request)
  const { teamId } = await context.params
  const db = await getDatabase()
  await db.execute({
    sql: 'DELETE FROM slack_grants WHERE user_id = ? AND team_id = ?',
    args: [caller.userId, teamId]
  })
  return noContent()
}

export async function hasSlackGrant(userId: string, teamId: string): Promise<boolean> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT 1 FROM slack_grants WHERE user_id = ? AND team_id = ?',
      args: [userId, teamId]
    })
  ).rows[0]
  return row !== undefined
}

/**
 * The account's config token for a workspace, rotated first when it is near its expiry. A grant
 * Slack no longer takes is forgotten, and the caller gets 409 grant_expired: paste a new one.
 */
export async function slackGrant(
  userId: string,
  teamId: string,
  now = Date.now()
): Promise<SlackGrant> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM slack_grants WHERE user_id = ? AND team_id = ?',
      args: [userId, teamId]
    })
  ).rows[0]
  if (!row) {
    throw new HttpError(409, 'grant_expired')
  }
  const slackUserId = String(row.slack_user_id)
  const access = unsealSlackSecret(String(row.access_sealed), accessContext(userId, teamId))
  if (access && Number(row.access_expires_at) - ROTATE_AHEAD_MS > now) {
    return { userId, teamId, slackUserId, accessToken: access }
  }
  const refresh = unsealSlackSecret(String(row.refresh_sealed), refreshContext(userId, teamId))
  try {
    if (!refresh) {
      throw new HttpError(409, 'grant_expired')
    }
    const rotation = await rotate(refresh)
    await storeRotation(userId, { ...rotation, teamId }, now)
    return { userId, teamId, slackUserId: rotation.userId, accessToken: rotation.token }
  } catch (error) {
    if (error instanceof HttpError && error.code === 'grant_expired') {
      await db.execute({
        sql: 'DELETE FROM slack_grants WHERE user_id = ? AND team_id = ? AND refresh_sealed = ?',
        args: [userId, teamId, String(row.refresh_sealed)]
      })
    }
    throw error
  }
}

/** A config-token call: a token Slack refuses as revoked forgets the grant (grant_expired). */
export async function withSlackGrant<T>(
  grant: SlackGrant,
  run: (token: string) => Promise<T>
): Promise<T> {
  try {
    return await run(grant.accessToken)
  } catch (error) {
    if (
      error instanceof SlackApiError &&
      ['invalid_auth', 'token_revoked', 'token_expired', 'not_authed'].includes(error.error)
    ) {
      const db = await getDatabase()
      await db.execute({
        sql: 'DELETE FROM slack_grants WHERE user_id = ? AND team_id = ?',
        args: [grant.userId, grant.teamId]
      })
      throw new HttpError(409, 'grant_expired')
    }
    throw error
  }
}
