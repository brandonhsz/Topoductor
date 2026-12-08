import {
  createStructuredAgentSessionCatalogReads,
  structuredAgentSessionCatalogScopeOwned
} from '../options/structured-agent-session-catalog-reads'
import { revealStructuredAgentSession } from './structured-agent-session-reveal'
import type { StructuredAgentSessionClientDelivery } from '../publication/subscribers/structured-agent-session-client-delivery'
import type { AgentSessionExecutionLocation } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAttentionRead } from '../../../../shared/agent-session/agent-session-attention'
import * as providerSupport from '../providers/structured-agent-session-provider-support'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession
} from './structured-agent-session-host-types'
import {
  queuedSendAnswer,
  structuredSendAnswer
} from '../delivery/structured-agent-session-queued-send-answer'

type ReadContext = {
  deps: StructuredAgentSessionHostDeps
  sessions: Map<string, StructuredAgentSessionHostSession>
  serialize: <T>(id: string, task: () => Promise<T>) => Promise<T>
  readCommands: StructuredAgentSessionClientDelivery['readCommandsSettled']
  conversation: (id: string) => Promise<StructuredAgentSessionHostSession>
}

/** Readers share the conversation owner; inventory never founds a journal or prepares a provider. */
export function createStructuredAgentSessionConversationReads(context: () => ReadContext) {
  const readModelCatalog = createStructuredAgentSessionCatalogReads(() => ({
    deps: context().deps,
    serialize: context().serialize,
    scopeOwned: async (params) => {
      const record = params.sessionId
        ? context().deps.store.getConversation(params.sessionId)
        : undefined
      if (
        record &&
        (record.provider !== params.agent ||
          !providerSupport.agentDrivesSession(context().deps.agents, record))
      ) {
        return null
      }
      if (!record) {
        return null
      }
      if (!context().deps.store.getRecord(record.sessionId)) {
        return structuredAgentSessionCatalogScopeOwned(context().deps, params, undefined)
      }
      return structuredAgentSessionCatalogScopeOwned(
        context().deps,
        params,
        context().sessions.get(record.sessionId)
      )
    }
  }))
  const journalOf = async (id: string) => (await context().conversation(id)).journal
  return {
    journalCurrentRead: async (sessionId: string, inputIds?: readonly string[]) =>
      (await context().conversation(sessionId)).journal.currentRead(inputIds),

    readModelCatalog,
    attentionReads: {
      workspace: async (
        location: AgentSessionExecutionLocation
      ): Promise<(StructuredAttentionRead & { scope: AgentSessionExecutionLocation })[]> => {
        const { deps, sessions } = context()
        const reads = await Promise.all(
          deps.store.workspaceAttentionReads(location).map(async (read) => {
            const journal = sessions.get(read.sessionId)?.journal
            try {
              return journal
                ? { ...read, observedCursor: await journal.readInOrder(journal.cursor) }
                : read
            } catch (error) {
              deps.logger.warn('capturing a workspace attention boundary failed', {
                scope: 'workspace-attention-read',
                sessionId: read.sessionId,
                error
              })
              return null
            }
          })
        )
        return reads.flatMap((read) => (read ? [read] : []))
      },
      sessionLocation: (id: string): AgentSessionExecutionLocation | null =>
        context().deps.store.getConversation(id)?.location ?? null
    },
    queuedSendAnswer: async (id: string, messageId: string) =>
      queuedSendAnswer(await journalOf(id), messageId),
    sendAnswer: async (id: string, messageId: string) =>
      structuredSendAnswer(
        await journalOf(id),
        (operationId) => context().deps.store.readCommandReceipt({ kind: 'global' }, operationId),
        id,
        messageId
      ),
    readCommands: (id: string, commandsOnRequest = false) =>
      context().readCommands(id, commandsOnRequest),
    supportsCreate: (location: AgentSessionExecutionLocation, agent: string) =>
      providerSupport.adapterSupportsCreate(context().deps.adapter, location, agent),
    knownAgentIds: () => providerSupport.knownAgentIds(context().deps),
    agentDefinitions: () => context().deps.agents.definitions(),
    revealSession: (id: string) => {
      const { deps, conversation } = context()
      return revealStructuredAgentSession(deps, id, conversation)
    },
    sessionAgent: (id: string) => context().deps.store.getConversation(id)?.provider ?? null,
    /** The home a running child launched under. ACP adapters report none, so `orPinned` falls
     *  back to the record's pinned home while a child runs. */
    childAccountHome: (id: string, orPinned = false) => {
      const { sessions, deps } = context()
      const child = sessions.get(id)?.child
      return child && orPinned
        ? (child.accountHome ?? deps.store.getConversation(id)?.accountHome)
        : child?.accountHome
    },
    /** The saved account a running child launched on, when its agent names one. */
    childAccountKey: (id: string): string | undefined =>
      context().sessions.get(id)?.child?.accountKey,
    holdsSessions: () => context().deps.store.holdsRecords(),
    onSessionsHeld: (listener: () => void) => context().deps.store.onFirstRecord(listener),
    prospectiveAccountHome: (id: string) => {
      const { deps, serialize } = context()
      return serialize(
        id,
        async () => (await deps.launchAccountHome?.(deps.store.requireWritableRecord(id))) ?? null
      )
    }
  }
}
