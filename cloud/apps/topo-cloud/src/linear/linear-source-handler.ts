// Linear's part of the routes all sources share (connector-source-handlers.ts).
import type { ConnectorLink, ConnectorReplyRequest } from '@topo-cloud/connector-contract'
import type { ConnectorSourceHandler } from '../connector/connector-source-handlers'
import { readHostBots } from '../connector/connector-hosts'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { HttpError } from '../http/json-endpoint'
import {
  decideLinearAccessRequest,
  listLinearAccessRequests,
  redeemLinearAccessRequest
} from './linear-access-requests'
import { isLinearRef, linearAct } from './linear-actions'
import { LINEAR_CLOUD_FEATURES } from './linear-cloud-features'
import { linearConfig, type LinearConfig } from './linear-config'
import { readLinearConversation } from './linear-conversations'
import { postLinearActivity, postLinearComment } from './linear-posts'
import { accountLinearLinks, unlinkLinearUser } from './linear-user-links'
import { readLinearWorkspace } from './linear-workspaces'

function requireConfig(): LinearConfig {
  const config = linearConfig()
  if (!config) {
    throw new HttpError(404, 'not_this_hosts_thread')
  }
  return config
}

// Linear has no inline review notes: they follow the text.
function replyText(body: ConnectorReplyRequest): string {
  const notes = body.review?.comments.map(
    (comment) => `- \`${comment.path}:${comment.line}\` ${comment.body}`
  )
  return notes?.length ? `${body.text}\n\n${notes.join('\n')}` : body.text
}

async function reply(caller: ConnectorCaller, body: ConnectorReplyRequest) {
  const config = requireConfig()
  const conversation = await readLinearConversation(caller.userId, body.conversation.externalId)
  if (!conversation) {
    throw new HttpError(404, 'not_this_hosts_thread')
  }
  const postKey = `reply:${body.replyId}`
  const text = replyText(body)
  const posted = conversation.agentSessionId
    ? await postLinearActivity(config, {
        userId: caller.userId,
        postKey,
        workspaceId: conversation.workspaceId,
        agentSessionId: conversation.agentSessionId,
        type: 'response',
        body: text
      })
    : await postLinearComment(config, {
        userId: caller.userId,
        postKey,
        workspaceId: conversation.workspaceId,
        issueId: conversation.issueId,
        body: text,
        botName: (await readHostBots(conversation.userId, conversation.machineId)).find(
          (bot) => bot.id === conversation.botId
        )?.name
      })
  return { status: 'posted' as const, messageId: posted.messageId }
}

async function links(caller: ConnectorCaller): Promise<ConnectorLink[]> {
  const linked = await accountLinearLinks(caller.userId)
  return Promise.all(
    linked.map(async (link) => ({
      source: 'linear' as const,
      workspaceId: link.workspaceId,
      workspaceName: (await readLinearWorkspace(link.workspaceId))?.name ?? '',
      userId: link.linearUserId,
      name: link.name,
      linkedAt: link.linkedAt
    }))
  )
}

// Linear's capabilities and places come from its own act, as one source's part of the whole.
async function actResult(caller: ConnectorCaller, botId: string, verb: 'capabilities' | 'places') {
  const config = linearConfig()
  const answer = config ? await linearAct(config, caller, { v: 1, botId, verb, args: {} }) : null
  return answer?.ok ? answer.result : {}
}

export const linearSourceHandler: ConnectorSourceHandler = {
  enabled: (env) => linearConfig(env) !== null,
  features: LINEAR_CLOUD_FEATURES,
  reply,
  ownsActionInput: isLinearRef,
  act: async (caller, body) => {
    const config = linearConfig()
    return config
      ? linearAct(config, caller, body)
      : { ok: false, refusal: 'unsupported', message: 'Linear is off on this Topo Cloud.' }
  },
  capabilities: async (caller, botId) =>
    (await actResult(caller, botId, 'capabilities')).sources ?? [],
  places: async (caller, botId) => (await actResult(caller, botId, 'places')).workspaces ?? [],
  links: {
    list: links,
    unlink: (caller, workspaceId, userId) => unlinkLinearUser(caller.userId, workspaceId, userId)
  },
  accessRequests: {
    list: (caller) => listLinearAccessRequests(caller.userId),
    redeem: (caller, token, botIds) => redeemLinearAccessRequest(caller.userId, token, botIds),
    decide: (caller, requestId, decision) =>
      decideLinearAccessRequest(caller.userId, requestId, decision)
  }
}
