import { TOPO_SESSION_ADDRESS_PREFIX } from '#shared/agent-session/identity/topo-session-address-prefix'
import {
  isTopoSessionId,
  parseTopoSessionAddress,
  type TopoSessionId
} from '#shared/agent-session/identity/topo-session-address'
import { isTerminalHandle } from '#shared/terminal/terminal-handle-prefix'
import type { AgentSessionConversationView } from '#shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { AGENT_CONVERSATION_REFUSAL_CODES as CODES } from '#shared/agent-conversations/agent-conversation-contracts'
import { lookupTopoAgentSession } from '../orchestration/mailbox/routing/structured-session-mail-address'
import {
  conversationRecordReader,
  readAgentSessionRecordStore,
  type AgentSessionRecordReader
} from '../orchestration/addressing/session-lineage/structured-session-lineage'
import { canonicalTopoSessionId } from '../orchestration/addressing/session-lineage/canonical-topo-session-id'
import { agentHookServer } from '../../agent-hooks/server/agent-hook-server'
import type { AgentSessionRecordStore } from '../agent-session/records/agent-session-record-store'
import { AgentConversationRefusal } from './agent-conversation-refusal'
import { isReverseLookupUnavailable } from '../../agent-hooks/identity/agent-identity-worker-protocol'

export type ResolvedAgentConversation =
  | {
      kind: 'chat'
      /** The conversation's /clear root, the ID Copy Topo Session ID copies. */
      topoSessionId: TopoSessionId
      record: AgentSessionConversationView
      store: AgentSessionRecordReader
    }
  | { kind: 'terminal'; topoSessionId: TopoSessionId }

/** One Topo session ID to the conversation it names on this host: chats first, from the chat
 *  store alone, then this host's terminal agent ids. Resolution reads records only; it never
 *  needs, starts or wakes a running agent. */
export async function resolveAgentConversation(
  host: { openAgentSessionRecordStore(): Promise<AgentSessionRecordStore> },
  input: string
): Promise<ResolvedAgentConversation> {
  const text = input.trim()
  if (isTerminalHandle(text)) {
    throw new AgentConversationRefusal(
      CODES.terminalHandle,
      `${text} is a terminal handle, which changes when the terminal restarts. Use \`topo terminal …\` for it, or the agent's \`topo_session_id:\` from \`topo agent list\`.`
    )
  }
  const id = topoSessionIdOf(text)
  const store =
    readAgentSessionRecordStore() ??
    (await host
      .openAgentSessionRecordStore()
      .then(conversationRecordReader)
      .catch(() => null))
  // A provider's own id is matched as typed; only Topo IDs are respelled.
  const asTyped = store ? lookupTopoAgentSession(store, text) : null
  if (asTyped?.kind === 'provider-id') {
    throw providerIdRefusal(text, [asTyped.topoSessionId], store)
  }
  const found = store && id ? (id === text ? asTyped : lookupTopoAgentSession(store, id)) : null
  if (found?.kind === 'found' && store && id) {
    return {
      kind: 'chat',
      topoSessionId: canonicalTopoSessionId(id, store),
      record: found.record,
      store
    }
  }
  if (id) {
    const known = await agentHookServer.isTerminalAgentId(id)
    if (known === true) {
      return { kind: 'terminal', topoSessionId: id }
    }
    if (known === undefined) {
      throw new AgentConversationRefusal(
        CODES.unavailable,
        `Topo can't look up terminal agent IDs right now, so it can't tell whether agent ${id} runs here. Try again in a moment.`
      )
    }
  }
  // A provider's own id (a bare UUID can also pass as a Topo ID) gets the ID to use instead.
  const linked = text ? await agentHookServer.terminalAgentIdsOfProviderSession(text) : []
  if (linked === undefined) {
    throw new AgentConversationRefusal(
      CODES.unavailable,
      `Topo can't look up agent IDs right now, so it can't tell whether ${text} names an agent here. Try again in a moment.`
    )
  }
  if (isReverseLookupUnavailable(linked)) {
    // Chat and terminal membership both missed, and this file can't convert provider ids: that
    // says nothing about whether the agent exists or where.
    throw new AgentConversationRefusal(
      CODES.unavailable,
      `Topo can't tell what ${text} names: no agent here has that ID, and this identity file can't look up provider conversation ids in the current version. Copy the agent's ID with Copy Topo Session ID, or find it with \`topo agent list\`.`
    )
  }
  if (Array.isArray(linked) && linked.length > 0) {
    throw providerIdRefusal(text, linked, store)
  }
  throw id
    ? new AgentConversationRefusal(
        CODES.unknown,
        `No agent ${text} on this Topo. If it runs on another host, run this there or add \`--environment <host>\`.`
      )
    : new AgentConversationRefusal(
        CODES.invalidId,
        `${text || 'That'} is not a Topo session ID. Find agents' IDs with \`topo agent list\`, or copy one with Copy Topo Session ID.`
      )
}

/** The Topo ID `text` spells: an `topo_session_id:` address or a bare ID. Older IDs spell their
 *  UUID with underscores, so a hyphenated legacy `<agent>_<uuid>` is respelled to match. */
function topoSessionIdOf(text: string): TopoSessionId | null {
  const bare = (
    text.startsWith(TOPO_SESSION_ADDRESS_PREFIX)
      ? text.slice(TOPO_SESSION_ADDRESS_PREFIX.length)
      : text
  ).replace(
    /_([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})$/i,
    '_$1_$2_$3_$4_$5'
  )
  return text.startsWith(TOPO_SESSION_ADDRESS_PREFIX)
    ? parseTopoSessionAddress(`${TOPO_SESSION_ADDRESS_PREFIX}${bare}`)
    : isTopoSessionId(bare)
      ? bare
      : null
}

export function terminalAgentSendRefusal(topoSessionId: TopoSessionId): AgentConversationRefusal {
  return new AgentConversationRefusal(
    CODES.terminalUnsupported,
    `Agent ${topoSessionId} is a terminal agent. Nothing was sent. ` +
      `For a connected terminal, find \`terminalHandle\` in \`topo agent show ${TOPO_SESSION_ADDRESS_PREFIX}${topoSessionId} --json\`. ` +
      'From another Topo terminal, run `topo orchestration send --to <handle> --subject <topic> --body <text>`. ' +
      'For a paired server, add `--environment <server>` to `agent show` and `--on <server>` to `orchestration send`.'
  )
}

function providerIdRefusal(
  given: string,
  topoSessionIds: readonly string[],
  store: AgentSessionRecordReader | null
): AgentConversationRefusal {
  const addresses = topoSessionIds.map(
    (id) =>
      `${TOPO_SESSION_ADDRESS_PREFIX}${isTopoSessionId(id) ? canonicalTopoSessionId(id, store) : id}`
  )
  return new AgentConversationRefusal(
    CODES.providerId,
    `${given} is the agent's own conversation id, not its Topo session ID. Address it as ${addresses.join(' or ')}.`
  )
}
