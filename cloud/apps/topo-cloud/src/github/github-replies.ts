// POST /v1/connector/replies for a GitHub thread: the bot's words as a comment from the Topo app, or
// as one pull request review when they carry inline notes. A replyId posts once.
import type { ConnectorReplyRequest, ConnectorReplyResponse } from '@topo-cloud/connector-contract'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { readHostBots } from '../connector/connector-hosts'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'
import type { GitHubAppConfig } from './github-app-config'
import {
  foldedReviewText,
  postIssueComment,
  postPullRequestReview,
  signedBody
} from './github-comments'
import { parseBotMention } from './github-mentions'
import { readGitHubThread, type GitHubThread } from './github-threads'

export async function botNameOf(
  userId: string,
  machineId: string,
  botId: string
): Promise<string | null> {
  return (await readHostBots(userId, machineId)).find((bot) => bot.id === botId)?.name ?? null
}

/** The caller's thread, or the refusal a conversation of another account or none gets. */
export async function requireOwnThread(
  caller: ConnectorCaller,
  externalId: string
): Promise<GitHubThread> {
  const thread = await readGitHubThread(externalId)
  if (!thread || thread.userId !== caller.userId) {
    throw new HttpError(404, 'not_this_hosts_thread')
  }
  return thread
}

export async function githubPostedBefore(userId: string, key: string): Promise<string | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT message_id FROM github_replies WHERE user_id = ? AND reply_id = ?',
      args: [userId, key]
    })
  ).rows[0]
  return row ? String(row.message_id) : null
}

export async function rememberGitHubPost(
  userId: string,
  key: string,
  messageId: string
): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO github_replies (user_id, reply_id, message_id, created_at) VALUES (?, ?, ?, ?)
          ON CONFLICT DO NOTHING`,
    args: [userId, key, messageId, Date.now()]
  })
}

/** Why a post can't wake a bot: the app's own comments ask nothing. */
export function mentionNotices(config: GitHubAppConfig, text: string): string[] | undefined {
  return parseBotMention(text, config.mentions)
    ? [`Posts by the Topo app ask no bot: @${config.mentions[0]} in this one wakes none.`]
    : undefined
}

export async function replyOnGitHub(
  config: GitHubAppConfig,
  caller: ConnectorCaller,
  body: ConnectorReplyRequest
): Promise<ConnectorReplyResponse> {
  const thread = await requireOwnThread(caller, body.conversation.externalId)
  const notices = mentionNotices(config, body.text)
  const earlier = await githubPostedBefore(caller.userId, body.replyId)
  if (earlier) {
    return { status: 'posted', messageId: earlier, ...(notices ? { notices } : {}) }
  }
  const botName = await botNameOf(thread.userId, thread.machineId, thread.botId)
  const comments = body.review?.comments ?? []
  let messageId: string
  const review =
    comments.length > 0 && thread.kind === 'pull_request'
      ? await postPullRequestReview(
          config,
          thread.repo,
          thread.number,
          signedBody(body.text, botName),
          comments
        )
      : null
  if (review) {
    messageId = `review-${review.id}`
  } else {
    const text = comments.length > 0 ? foldedReviewText(body.text, comments) : body.text
    messageId = (
      await postIssueComment(config, thread.repo, thread.number, signedBody(text, botName))
    ).id
  }
  await rememberGitHubPost(caller.userId, body.replyId, messageId)
  return { status: 'posted', messageId, ...(notices ? { notices } : {}) }
}
