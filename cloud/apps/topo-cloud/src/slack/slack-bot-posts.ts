// Posting as a bot: answers to its threads (/v1/connector/replies), its own posts
// (…/bots/:id/posts), each once per idempotency key.
import {
  ConnectorBotPostRequestSchema,
  type ConnectorReplyRequest,
  type ConnectorReplyResponse
} from '@topo-cloud/connector-contract'
import { hostsWithBot } from '../connector/connector-hosts'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, noContent } from '../http/json-endpoint'
import {
  asSlackBot,
  readSlackAppByKey,
  requireInstalledApp,
  type SlackBotApp
} from './slack-bot-app-records'
import { requireCallerBot } from './slack-bot-app-setup'
import { readSlackThread } from './slack-threads'
import { slackString } from './slack-web-api'

// chat.postMessage's markdown_text takes at most this many characters.
const MAX_MARKDOWN_CHARS = 12_000

/** Posts Markdown as the bot, or answers the ts it posted under `postKey` before. */
export async function postAsBot(
  app: SlackBotApp,
  postKey: string,
  channelId: string,
  text: string,
  threadTs?: string | null,
  now = Date.now()
): Promise<string> {
  const db = await getDatabase()
  const earlier = (
    await db.execute({
      sql: 'SELECT ts FROM slack_posts WHERE app_key = ? AND post_key = ?',
      args: [app.appKey, postKey]
    })
  ).rows[0]
  if (earlier) {
    return String(earlier.ts)
  }
  const markdown =
    text.length > MAX_MARKDOWN_CHARS ? `${text.slice(0, MAX_MARKDOWN_CHARS - 1)}…` : text
  const posted = await asSlackBot(app, 'chat.postMessage', {
    channel: channelId,
    markdown_text: markdown,
    ...(threadTs ? { thread_ts: threadTs } : {})
  })
  const ts = slackString(posted.ts)
  if (!ts) {
    throw new HttpError(503, 'slack_unavailable')
  }
  await db.execute({
    sql: `INSERT INTO slack_posts (app_key, post_key, channel_id, ts, created_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT DO NOTHING`,
    args: [app.appKey, postKey, slackString(posted.channel) ?? channelId, ts, now]
  })
  return ts
}

/** The Slack part of POST /v1/connector/replies: the answer goes to the thread the bot was asked in. */
export async function postSlackReply(
  caller: ConnectorCaller,
  reply: ConnectorReplyRequest
): Promise<ConnectorReplyResponse> {
  const thread = await readSlackThread(caller.userId, reply.conversation.externalId)
  if (!thread || !(await hostsWithBot(caller.userId, thread.botId)).includes(caller.machineId)) {
    throw new HttpError(409, 'not_this_hosts_thread')
  }
  const app = await readSlackAppByKey(thread.appKey)
  if (app?.state !== 'installed') {
    throw new HttpError(404, 'not_installed')
  }
  const messageId = await postAsBot(
    app,
    `reply:${reply.replyId}`,
    thread.channelId,
    reply.text,
    thread.threadTs
  )
  return { status: 'posted', messageId }
}

/** POST /v1/connector/bots/:botId/posts (a Slack channel's): 204 once posted. */
export async function postSlackBotMessage(
  caller: ConnectorCaller,
  botId: string,
  body: unknown
): Promise<Response> {
  const parsed = ConnectorBotPostRequestSchema.safeParse(body)
  if (!parsed.success) {
    throw new HttpError(400, 'invalid_request')
  }
  await requireCallerBot(caller, botId)
  const app = await requireInstalledApp(caller.userId, botId, parsed.data.teamId)
  await postAsBot(app, `post:${parsed.data.postId}`, parsed.data.channelId, parsed.data.text)
  return noContent()
}
