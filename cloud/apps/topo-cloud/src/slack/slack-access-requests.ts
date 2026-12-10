// "Request access" in Slack: someone a bot doesn't take presses it, the request is kept with who they
// are as Slack signed it, and the owner reviews it in Topo through the access-requests routes.
import { randomBytes } from 'node:crypto'
import type { ConnectorAccessRequest, ConnectorBot } from '@topo-cloud/connector-contract'
import { hashToken, newRecordId } from '../auth/opaque-tokens'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'
import type { Row } from '@libsql/client'
import { slackBotMembers, slackPerson } from './slack-askers'
import { asSlackBot, readBotSlackApp, type SlackBotApp } from './slack-bot-app-records'
import { readAccountBot } from './slack-bot-app-setup'
import { slackObject, slackString } from './slack-web-api'

export const SLACK_REQUEST_ACCESS_ACTION = 'topo_request_access'
const REQUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000
const GRANTED_SHOWN_MS = 7 * 24 * 60 * 60 * 1000

/** Tells someone the bot doesn't take that they can't ask it, with a button to ask its owner. */
export async function offerSlackAccessRequest(
  app: SlackBotApp,
  bot: ConnectorBot,
  where: { userId: string; channelId: string; threadTs?: string }
): Promise<void> {
  const text = `Only the people ${bot.name}'s owner added can ask it.`
  await asSlackBot(app, 'chat.postEphemeral', {
    channel: where.channelId,
    user: where.userId,
    ...(where.threadTs ? { thread_ts: where.threadTs } : {}),
    text,
    blocks: [
      { type: 'section', text: { type: 'plain_text', text } },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            action_id: SLACK_REQUEST_ACCESS_ACTION,
            text: { type: 'plain_text', text: 'Request access' },
            value: bot.id
          }
        ]
      }
    ]
  }).catch(() => undefined)
}

async function directMessage(app: SlackBotApp, userId: string, text: string): Promise<void> {
  const opened = await asSlackBot(app, 'conversations.open', { users: userId })
  const channel = slackString(slackObject(opened.channel).id)
  if (channel) {
    await asSlackBot(app, 'chat.postMessage', { channel, text })
  }
}

/** A press of Request access: one pending request per person, and a DM to the owner with its link. */
export async function requestSlackAccess(
  app: SlackBotApp,
  requesterId: string,
  now = Date.now()
): Promise<string> {
  const bot = await readAccountBot(app.userId, app.botId)
  if (!bot) {
    return 'This bot is not available right now.'
  }
  if (slackBotMembers(bot, app.teamId).includes(requesterId)) {
    return `You can already ask ${bot.name}.`
  }
  const person = await slackPerson(app, requesterId)
  const token = randomBytes(32).toString('base64url')
  const requester = {
    id: requesterId,
    name: person.name ?? requesterId,
    handle: person.handle ?? person.name ?? requesterId,
    detail: person.realName ?? '',
    ...(person.avatarUrl ? { avatarUrl: person.avatarUrl } : {})
  }
  const db = await getDatabase()
  const inserted = await db.execute({
    sql: `INSERT INTO slack_access_requests (request_id, token_hash, user_id, bot_id, team_id, team_name,
            requester_id, requester_json, state, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
          ON CONFLICT DO NOTHING`,
    args: [
      newRecordId('sar'),
      hashToken(token),
      app.userId,
      app.botId,
      app.teamId,
      app.teamName ?? '',
      requesterId,
      JSON.stringify(requester),
      now,
      now + REQUEST_TTL_MS
    ]
  })
  if (inserted.rowsAffected === 0) {
    return `You already asked for access to ${bot.name}.`
  }
  await directMessage(
    app,
    app.ownerSlackUserId,
    `${requester.name} asked to use ${bot.name}. Review in Topo: orca://bot/access-request?t=${token}`
  ).catch(() => undefined)
  return `Asked ${bot.name}'s owner to add you.`
}

function toRequest(row: Row): ConnectorAccessRequest {
  return {
    requestId: String(row.request_id),
    botId: String(row.bot_id),
    source: 'slack',
    workspaceId: String(row.team_id),
    workspaceName: String(row.team_name),
    requester: JSON.parse(String(row.requester_json)) as ConnectorAccessRequest['requester'],
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at)
  }
}

/** The account's pending Slack requests, newest first, and recent grants its bots don't list yet. */
export async function listSlackAccessRequests(caller: ConnectorCaller, now = Date.now()) {
  const db = await getDatabase()
  const pending = (
    await db.execute({
      sql: `SELECT * FROM slack_access_requests WHERE user_id = ? AND state = 'pending' AND expires_at > ?
            ORDER BY created_at DESC`,
      args: [caller.userId, now]
    })
  ).rows.map(toRequest)
  const recent = (
    await db.execute({
      sql: `SELECT * FROM slack_access_requests WHERE user_id = ? AND state = 'granted' AND decided_at > ?
            ORDER BY decided_at DESC`,
      args: [caller.userId, now - GRANTED_SHOWN_MS]
    })
  ).rows.map(toRequest)
  const granted: ConnectorAccessRequest[] = []
  for (const request of recent) {
    const bot = await readAccountBot(caller.userId, request.botId)
    if (bot && !slackBotMembers(bot, request.workspaceId).includes(request.requester.id)) {
      granted.push(request)
    }
  }
  return { requests: pending, granted }
}

/** Opens a request from its link, once, for the bot owner's account; null when it isn't a Slack one. */
export async function redeemSlackAccessRequest(
  caller: ConnectorCaller,
  token: string,
  botIds: string[] | undefined,
  now = Date.now()
): Promise<ConnectorAccessRequest | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM slack_access_requests WHERE token_hash = ?',
      args: [hashToken(token)]
    })
  ).rows[0]
  if (!row) {
    return null
  }
  if (String(row.user_id) !== caller.userId) {
    throw new HttpError(403, 'wrong_account')
  }
  if (botIds && !botIds.includes(String(row.bot_id))) {
    throw new HttpError(404, 'unknown_bot')
  }
  if (String(row.state) !== 'pending' || Number(row.expires_at) <= now) {
    throw new HttpError(409, 'expired')
  }
  await db.execute({
    sql: 'UPDATE slack_access_requests SET token_hash = ? WHERE request_id = ?',
    args: [`spent:${String(row.request_id)}`, String(row.request_id)]
  })
  return toRequest(row)
}

/** Closes one of the account's requests; false when it isn't a Slack one. */
export async function decideSlackAccessRequest(
  caller: ConnectorCaller,
  requestId: string,
  decision: 'granted' | 'declined',
  now = Date.now()
): Promise<boolean> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: `UPDATE slack_access_requests SET state = ?, decided_at = ?
            WHERE request_id = ? AND user_id = ? AND state = 'pending'
            RETURNING bot_id, team_id, requester_id`,
      args: [decision, now, requestId, caller.userId]
    })
  ).rows[0]
  if (!row) {
    const known = (
      await db.execute({
        sql: 'SELECT 1 FROM slack_access_requests WHERE request_id = ? AND user_id = ?',
        args: [requestId, caller.userId]
      })
    ).rows[0]
    return known !== undefined
  }
  if (decision === 'granted') {
    const app = await readBotSlackApp(caller.userId, String(row.bot_id), String(row.team_id))
    const bot = await readAccountBot(caller.userId, String(row.bot_id))
    if (app?.state === 'installed' && bot) {
      await directMessage(app, String(row.requester_id), `You can now ask ${bot.name}.`).catch(
        () => undefined
      )
    }
  }
  return true
}
