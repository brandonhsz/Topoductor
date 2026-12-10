// How a person's ask on GitHub went: 👀 once its machine took it, a public line when it never did or
// refused it, and a fresh start when the chat its send went to is gone.
import { CHAT_GONE_REFUSAL, CONNECTOR_LIMITS } from '@topo-cloud/connector-contract'
import type { DeliveryOrigin } from '../connector/connector-delivery-origins'
import { enqueueDelivery } from '../connector/connector-delivery-queue'
import { getDatabase } from '../database/topo-cloud-database'
import { githubAppConfig } from './github-app-config'
import {
  addReaction,
  postIssueComment,
  signedBody,
  type GitHubMessageKind
} from './github-comments'
import { readGitHubThread, type GitHubThread } from './github-threads'

type RequestRow = {
  thread: GitHubThread
  commentId: string | null
  commentKind: GitHubMessageKind
  botName: string
  restart: Record<string, unknown> | null
}

async function readRequest(requestId: string): Promise<RequestRow | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM github_requests WHERE request_id = ?',
      args: [requestId]
    })
  ).rows[0]
  const thread = row ? await readGitHubThread(String(row.external_id)) : null
  if (!row || !thread) {
    return null
  }
  return {
    thread,
    commentId: typeof row.comment_id === 'string' ? row.comment_id : null,
    commentKind: String(row.comment_kind) as GitHubMessageKind,
    botName: String(row.bot_name),
    restart: typeof row.restart_json === 'string' ? JSON.parse(row.restart_json) : null
  }
}

async function setStarted(externalId: string, started: boolean) {
  const db = await getDatabase()
  await db.execute({
    sql: 'UPDATE github_threads SET started = ? WHERE external_id = ?',
    args: [started ? 1 : 0, externalId]
  })
}

export const githubRequestDeliveryOrigin: DeliveryOrigin = {
  async received(requestId) {
    const config = githubAppConfig()
    const request = config ? await readRequest(requestId) : null
    if (!config || !request) {
      return
    }
    const { thread } = request
    await addReaction(
      config,
      thread.repo,
      thread.number,
      request.commentKind,
      request.commentId,
      'eyes'
    ).catch(() => false)
  },
  async settled(requestId, settlement, now) {
    const config = githubAppConfig()
    const request = config ? await readRequest(requestId) : null
    if (!config || !request) {
      return
    }
    const { thread } = request
    if (
      settlement.outcome === 'refused' &&
      settlement.reason === CHAT_GONE_REFUSAL &&
      request.restart
    ) {
      // The chat is gone on its machine: the thread is free, and a new chat starts with this ask.
      await enqueueDelivery(
        {
          userId: thread.userId,
          machineId: thread.machineId,
          deliveryId: `${requestId}:restart`.slice(0, 128),
          kind: 'start',
          conversation: { source: 'github', externalId: thread.externalId },
          expiresAt: now + CONNECTOR_LIMITS.requestWaitMs,
          fields: request.restart,
          requiresFeatures: [],
          requiresSource: 'github',
          origin: { kind: 'github_request', id: requestId }
        },
        now
      )
      await setStarted(thread.externalId, true)
      return
    }
    const words =
      settlement.outcome === 'expired' || settlement.outcome === 'lapsed'
        ? `${request.botName}'s computer didn't pick this up in time. Ask again once it is online.`
        : settlement.outcome === 'refused'
          ? `${request.botName} couldn't take this request (${settlement.reason}).`
          : null
    if (!words) {
      return
    }
    // A start that never ran leaves the thread without a chat: the next ask starts one.
    if (!request.restart) {
      await setStarted(thread.externalId, false)
    }
    await postIssueComment(config, thread.repo, thread.number, signedBody(words, null)).catch(
      (error: unknown) => console.warn('[github] could not post a request outcome', error)
    )
  }
}
