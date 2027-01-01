import { nativeChatQueueFollowUps } from '#shared/native-chat/input/composer/native-chat-follow-up-behavior'
import { AGENT_SESSION_QUEUED_MESSAGES_RUNTIME_CAPABILITY } from '#shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { AGENT_SESSION_SEND_SKILLS_RUNTIME_CAPABILITY } from '#shared/agent-session/lifecycle/operations/agent-session-create-capabilities'
import { decodeHostStatusReply, readHostStatusReply } from '../../../../query/host-status-query'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import { callAgentSession } from '../../agent-session/mobile-structured-agent-session-rpc'
import {
  botQueueFollowUpsRead,
  nativeChatQueueFollowUpsRead
} from '../../preferences/mobile-native-chat-host-preference-operations'

/** How the chat itself would send now: into the running turn, or behind it. */
export async function readSendTerms(client: RpcClient, sessionId: string, botChat: boolean) {
  const [status, history, options, own, bots] = await Promise.all([
    readHostStatusReply(client),
    callAgentSession(client, 'agentSession.history', { sessionId, direction: 'tail', limit: 1 }),
    callAgentSession(client, 'agentSession.options', { sessionId }).catch(() => null),
    nativeChatQueueFollowUpsRead.request(client),
    botChat ? botQueueFollowUpsRead.request(client) : null
  ])
  const fence = history.page.fence ?? (history.ok ? undefined : history.fence)
  const capabilities = decodeHostStatusReply(status)?.status?.capabilities ?? []
  const preference = nativeChatQueueFollowUpsRead.interpret(own)
  const botPreference = bots && botQueueFollowUpsRead.interpret(bots)
  const follows =
    (botPreference?.accepted ? botPreference.value : null) ??
    (preference.accepted ? preference.value : null) ??
    nativeChatQueueFollowUps(null)
  return typeof fence === 'number'
    ? {
        fence,
        takesSkills: capabilities.includes(AGENT_SESSION_SEND_SKILLS_RUNTIME_CAPABILITY),
        keepsQueue: capabilities.includes(AGENT_SESSION_QUEUED_MESSAGES_RUNTIME_CAPABILITY),
        queues: follows || options?.steering === 'queue'
      }
    : null
}
