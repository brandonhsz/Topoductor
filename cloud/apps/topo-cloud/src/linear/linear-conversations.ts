// The conversations the cloud opens for bots in Linear: an agent session (a mention or delegation)
// or an issue's comments (a bot:<handle> label, an automation's run). Replies post back to the one
// the conversation names.
import type { Row } from '@libsql/client'
import { getDatabase } from '../database/topo-cloud-database'

export type LinearConversation = {
  userId: string
  externalId: string
  machineId: string
  botId: string
  workspaceId: string
  issueId: string
  issueKey: string
  agentSessionId: string | null
}

export const sessionConversationId = (sessionId: string) => `linear-session:${sessionId}`
export const issueConversationId = (issueId: string) => `linear-issue:${issueId}`

function toConversation(row: Row): LinearConversation {
  return {
    userId: String(row.user_id),
    externalId: String(row.external_id),
    machineId: String(row.machine_id),
    botId: String(row.bot_id),
    workspaceId: String(row.workspace_id),
    issueId: String(row.issue_id),
    issueKey: String(row.issue_key),
    agentSessionId: row.agent_session_id === null ? null : String(row.agent_session_id)
  }
}

/** Opens (or moves to the bot's current host) the account's conversation. */
export async function keepLinearConversation(
  conversation: LinearConversation,
  now = Date.now()
): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO linear_conversations (user_id, external_id, machine_id, bot_id, workspace_id, issue_id,
            issue_key, agent_session_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_id, external_id) DO UPDATE SET machine_id = excluded.machine_id,
            bot_id = excluded.bot_id, issue_key = excluded.issue_key, updated_at = excluded.updated_at`,
    args: [
      conversation.userId,
      conversation.externalId,
      conversation.machineId,
      conversation.botId,
      conversation.workspaceId,
      conversation.issueId,
      conversation.issueKey,
      conversation.agentSessionId,
      now,
      now
    ]
  })
}

export async function readLinearConversation(
  userId: string,
  externalId: string
): Promise<LinearConversation | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM linear_conversations WHERE user_id = ? AND external_id = ?',
      args: [userId, externalId]
    })
  ).rows[0]
  return row ? toConversation(row) : null
}

export async function sessionConversation(sessionId: string): Promise<LinearConversation | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM linear_conversations WHERE agent_session_id = ? ORDER BY updated_at DESC LIMIT 1',
      args: [sessionId]
    })
  ).rows[0]
  return row ? toConversation(row) : null
}
