// Slack places as the connector names them, and the threads a bot was asked in.
import { formatConnectorRef } from '@topo-cloud/connector-contract'
import { getDatabase } from '../database/topo-cloud-database'

/** `T:C:<thread ts>:<bot user>` for a channel thread, `T:D:D:<bot user>` for a DM (as the desktop reads it). */
export function slackConversationId(
  teamId: string,
  channelId: string,
  threadTs: string | null,
  botUserId: string
): string {
  return `${teamId}:${channelId}:${threadTs ?? channelId}:${botUserId}`
}

export type SlackPlace = {
  teamId: string
  channelId: string
  threadTs: string | null
  botUserId: string
}

/** The team, channel and thread a conversation id names; a DM has no thread. */
export function slackPlaceOf(externalId: string): SlackPlace | null {
  const [teamId, channelId, thread, botUserId] = externalId.split(':')
  if (!teamId || !channelId || !thread || !botUserId) {
    return null
  }
  return { teamId, channelId, threadTs: thread === channelId ? null : thread, botUserId }
}

export const isDirectMessage = (channelId: string) => channelId.startsWith('D')

export function slackRef(
  teamId: string,
  channelId: string,
  threadTs?: string,
  messageTs?: string
): string {
  return formatConnectorRef({
    source: 'slack',
    workspaceId: teamId,
    containerId: channelId,
    ...(threadTs ? { threadId: threadTs } : {}),
    ...(messageTs ? { messageId: messageTs } : {})
  })
}

export type SlackThread = {
  userId: string
  externalId: string
  machineId: string
  botId: string
  appKey: string
  channelId: string
  threadTs: string | null
}

export async function readSlackThread(
  userId: string,
  externalId: string
): Promise<SlackThread | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM slack_threads WHERE user_id = ? AND external_id = ?',
      args: [userId, externalId]
    })
  ).rows[0]
  return row
    ? {
        userId,
        externalId,
        machineId: String(row.machine_id),
        botId: String(row.bot_id),
        appKey: String(row.app_key),
        channelId: String(row.channel_id),
        threadTs: typeof row.thread_ts === 'string' ? row.thread_ts : null
      }
    : null
}

export async function recordSlackThread(thread: SlackThread, now = Date.now()): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO slack_threads (user_id, external_id, machine_id, bot_id, app_key, channel_id,
            thread_ts, started_at, last_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_id, external_id) DO UPDATE SET machine_id = excluded.machine_id,
            last_at = excluded.last_at`,
    args: [
      thread.userId,
      thread.externalId,
      thread.machineId,
      thread.botId,
      thread.appKey,
      thread.channelId,
      thread.threadTs,
      now,
      now
    ]
  })
}
