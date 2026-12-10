// Who a Topo account is in each Linear workspace, and the bot its requests there go to by default.
import type { Row } from '@libsql/client'
import { getDatabase } from '../database/topo-cloud-database'

export type LinearUserLink = {
  userId: string
  workspaceId: string
  linearUserId: string
  name: string
  handle: string
  email: string | null
  defaultBotId: string | null
  linkedAt: number
}

function toLink(row: Row): LinearUserLink {
  return {
    userId: String(row.user_id),
    workspaceId: String(row.workspace_id),
    linearUserId: String(row.linear_user_id),
    name: String(row.name),
    handle: String(row.handle),
    email: row.email === null ? null : String(row.email),
    defaultBotId: row.default_bot_id === null ? null : String(row.default_bot_id),
    linkedAt: Number(row.linked_at)
  }
}

/** Links (or re-links) the account; another Linear user before keeps none of its default bot. */
export async function linkLinearUser(
  link: Omit<LinearUserLink, 'defaultBotId' | 'linkedAt'>,
  now = Date.now()
): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO linear_user_links (user_id, workspace_id, linear_user_id, name, handle, email, linked_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_id, workspace_id) DO UPDATE SET
            default_bot_id = CASE WHEN linear_user_id = excluded.linear_user_id THEN default_bot_id END,
            linked_at = CASE WHEN linear_user_id = excluded.linear_user_id THEN linked_at ELSE excluded.linked_at END,
            linear_user_id = excluded.linear_user_id, name = excluded.name, handle = excluded.handle,
            email = excluded.email`,
    args: [
      link.userId,
      link.workspaceId,
      link.linearUserId,
      link.name,
      link.handle,
      link.email,
      now
    ]
  })
}

export async function accountLinearLinks(userId: string): Promise<LinearUserLink[]> {
  const db = await getDatabase()
  const rows = await db.execute({
    sql: 'SELECT * FROM linear_user_links WHERE user_id = ? ORDER BY linked_at',
    args: [userId]
  })
  return rows.rows.map(toLink)
}

export async function accountLinearLink(
  userId: string,
  workspaceId: string
): Promise<LinearUserLink | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM linear_user_links WHERE user_id = ? AND workspace_id = ?',
      args: [userId, workspaceId]
    })
  ).rows[0]
  return row ? toLink(row) : null
}

/** Every account linked in a workspace: the ones whose hosts its events are matched for. */
export async function workspaceLinearLinks(workspaceId: string): Promise<LinearUserLink[]> {
  const db = await getDatabase()
  const rows = await db.execute({
    sql: 'SELECT * FROM linear_user_links WHERE workspace_id = ? ORDER BY linked_at',
    args: [workspaceId]
  })
  return rows.rows.map(toLink)
}

export async function unlinkLinearUser(
  userId: string,
  workspaceId: string,
  linearUserId?: string
): Promise<boolean> {
  const db = await getDatabase()
  const removed = await db.execute(
    linearUserId === undefined
      ? {
          sql: 'DELETE FROM linear_user_links WHERE user_id = ? AND workspace_id = ?',
          args: [userId, workspaceId]
        }
      : {
          sql: 'DELETE FROM linear_user_links WHERE user_id = ? AND workspace_id = ? AND linear_user_id = ?',
          args: [userId, workspaceId, linearUserId]
        }
  )
  return removed.rowsAffected > 0
}

export async function setLinearDefaultBot(
  userId: string,
  workspaceId: string,
  botId: string | null
): Promise<boolean> {
  const db = await getDatabase()
  const updated = await db.execute({
    sql: 'UPDATE linear_user_links SET default_bot_id = ? WHERE user_id = ? AND workspace_id = ?',
    args: [botId, userId, workspaceId]
  })
  return updated.rowsAffected > 0
}
