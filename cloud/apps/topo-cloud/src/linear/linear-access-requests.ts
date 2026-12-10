// "Request access" from Linear: someone the bot doesn't take asked it, so its owner is asked to add
// them. The cloud records who asked from Linear's signed payload; only the owner's Topo adds them.
import type { ConnectorAccessRequest } from '@topo-cloud/connector-contract'
import type { Row } from '@libsql/client'
import { hashToken, newOpaqueToken, newRecordId } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'
import { linearRowOf, requireAccountBot } from './linear-bots'

const REQUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000
// A grant stays listed this long, so a Topo whose add failed can finish it.
const GRANT_LISTED_MS = 24 * 60 * 60 * 1000

type Requester = ConnectorAccessRequest['requester']

function toRequest(row: Row): ConnectorAccessRequest {
  return {
    requestId: String(row.request_id),
    botId: String(row.bot_id),
    source: 'linear',
    workspaceId: String(row.workspace_id),
    workspaceName: String(row.workspace_name),
    requester: JSON.parse(String(row.requester_json)) as Requester,
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at)
  }
}

/** Records a request; false when this person's request to this bot is already pending. */
export async function recordLinearAccessRequest(
  input: {
    ownerUserId: string
    botId: string
    workspaceId: string
    workspaceName: string
    requester: Requester
  },
  now = Date.now()
): Promise<boolean> {
  const db = await getDatabase()
  const pending = await db.execute({
    sql: `SELECT 1 FROM linear_access_requests WHERE owner_user_id = ? AND bot_id = ? AND workspace_id = ?
            AND requester_id = ? AND decided_at IS NULL AND expires_at > ?`,
    args: [input.ownerUserId, input.botId, input.workspaceId, input.requester.id, now]
  })
  if (pending.rows.length > 0) {
    return false
  }
  await db.execute({
    sql: `INSERT INTO linear_access_requests (request_id, token_hash, owner_user_id, bot_id, workspace_id,
            workspace_name, requester_id, requester_json, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      newRecordId('lar'),
      hashToken(newOpaqueToken('lart')),
      input.ownerUserId,
      input.botId,
      input.workspaceId,
      input.workspaceName,
      input.requester.id,
      JSON.stringify(input.requester),
      now,
      now + REQUEST_TTL_MS
    ]
  })
  return true
}

async function botListsPerson(userId: string, request: ConnectorAccessRequest): Promise<boolean> {
  try {
    const { bot } = await requireAccountBot(userId, request.botId)
    return linearRowOf(bot, request.workspaceId)?.members.includes(request.requester.id) ?? false
  } catch {
    return false
  }
}

/** The account's pending requests, newest first, and recent grants its bot doesn't list yet. */
export async function listLinearAccessRequests(
  userId: string,
  now = Date.now()
): Promise<{ requests: ConnectorAccessRequest[]; granted: ConnectorAccessRequest[] }> {
  const db = await getDatabase()
  const pending = await db.execute({
    sql: `SELECT * FROM linear_access_requests WHERE owner_user_id = ? AND decided_at IS NULL AND expires_at > ?
          ORDER BY created_at DESC`,
    args: [userId, now]
  })
  const grants = await db.execute({
    sql: `SELECT * FROM linear_access_requests WHERE owner_user_id = ? AND decision = 'granted' AND decided_at > ?
          ORDER BY decided_at DESC`,
    args: [userId, now - GRANT_LISTED_MS]
  })
  const granted: ConnectorAccessRequest[] = []
  for (const request of grants.rows.map(toRequest)) {
    if (!(await botListsPerson(userId, request))) {
      granted.push(request)
    }
  }
  return { requests: pending.rows.map(toRequest), granted }
}

/**
 * Opens a request from its link, once, for the owner's account. Null when the token isn't a Linear
 * request's, so another source may try it.
 */
export async function redeemLinearAccessRequest(
  userId: string,
  token: string,
  botIds: string[] | undefined,
  now = Date.now()
): Promise<ConnectorAccessRequest | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM linear_access_requests WHERE token_hash = ?',
      args: [hashToken(token)]
    })
  ).rows[0]
  if (!row) {
    return null
  }
  const request = toRequest(row)
  if (String(row.owner_user_id) !== userId || row.decided_at !== null || request.expiresAt <= now) {
    throw new HttpError(404, 'not_found')
  }
  if (botIds && !botIds.includes(request.botId)) {
    throw new HttpError(409, 'unknown_bot')
  }
  await db.execute({
    sql: 'UPDATE linear_access_requests SET token_hash = ? WHERE request_id = ?',
    args: [`spent:${request.requestId}`, request.requestId]
  })
  return request
}

/** Closes one of the account's requests; false when it names no Linear request. */
export async function decideLinearAccessRequest(
  userId: string,
  requestId: string,
  decision: 'granted' | 'declined',
  now = Date.now()
): Promise<boolean> {
  const db = await getDatabase()
  const found = await db.execute({
    sql: 'SELECT decided_at FROM linear_access_requests WHERE request_id = ? AND owner_user_id = ?',
    args: [requestId, userId]
  })
  if (found.rows.length === 0) {
    return false
  }
  await db.execute({
    sql: `UPDATE linear_access_requests SET decided_at = ?, decision = ?
          WHERE request_id = ? AND decided_at IS NULL`,
    args: [now, decision, requestId]
  })
  return true
}
