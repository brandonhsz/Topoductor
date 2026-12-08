import { agentSessionFailureFact } from '../../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../../shared/agent-session/failures/agent-session-failure-words'
import {
  agentSessionProviderHandleChainHead,
  type AgentSessionProviderHandleChain,
  type AgentSessionProviderHandleLink
} from '../../../../shared/agent-session/lifecycle/agent-session-provider-handle'
import { agentSessionProviderHandleKey } from '../../../../shared/agent-session/lifecycle/agent-session-provider-handle-encoding'
import {
  agentJournalItemKey,
  parseAgentJournalItemKey
} from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentType } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { JournalLoad } from '../../../native-chat/agent-session-journal/replay/journal-open'
import {
  createLegacyProviderTimelineIdentityScheme,
  providerTimelineKeyPart,
  spelledProviderTimelineItemKey
} from '../../../native-chat/agent-session-timeline/provider-timeline-identity'
import { AgentSessionStartFailure } from '../../../native-chat/agent-session-wire/startup/structured-agent-session-start-failure'
import type { AcpDialect } from '../../acp-dialects/acp-dialect'
import { nothingExchangedOn } from '../acp-structured-resume-history'
import type { ProviderTimelineEvent } from '../../../native-chat/agent-session-timeline/provider-timeline-event'
import { AcpAuthRequiredError, AcpRpcError } from '../../transport/acp-errors'
import type { AcpStructuredLaunch } from '../../launch/acp-structured-launch-resolution'
import { providerRequestTimeoutOf } from '../../../provider-process/provider-request-timeout'

import { temporaryAcpStartupAnswer } from './acp-startup-outcome'

const ACP_RESOURCE_NOT_FOUND = -32002
export const ACP_REOPEN_FAILED = 'ACP agent could not reopen its saved session; starting a new one'

export class AcpConversationBackendChanged extends Error {}

export function acpReplacement(key: string, reason: string, replacedAt: number) {
  return { replaces: { key, reason, replacedAt } }
}

export function acpReopenTakeover(
  error: unknown,
  resume: NonNullable<AcpStructuredLaunch['resume']>,
  start: { over: boolean; now: number; warn: (fields: { scope: string; error: unknown }) => void }
): Pick<AgentSessionProviderHandleLink, 'supersedesKey' | 'replaces'> {
  // A replacement session cannot resolve sign-in failure, a missed deadline or an abandoned start;
  // its own answer would replace the failure the user must see.
  if (
    error instanceof AcpAuthRequiredError ||
    temporaryAcpStartupAnswer(error) ||
    providerRequestTimeoutOf(error) ||
    start.over
  ) {
    throw error
  }
  if (
    error instanceof AcpRpcError &&
    error.code === ACP_RESOURCE_NOT_FOUND &&
    resume.mayBeUnsaved()
  ) {
    return { supersedesKey: resume.key }
  }
  start.warn({ scope: 'acp-restore-failed', error })
  return acpReplacement(resume.key, 'restore-failed', start.now)
}

export function acpIsBackendReplacementReason(reason: string | undefined): boolean {
  return reason === 'backend-changed' || reason === 'poisoned'
}

export function acpVerifyReplacementSession(
  options: { replacedBackend: boolean },
  acceptedSessionId: string,
  previousSessionId: string | undefined,
  takeover: { replaces?: { reason: string } } | null
): void {
  if (takeover && acceptedSessionId === previousSessionId) {
    throw new AgentSessionStartFailure(
      new Error('ACP agent reused the previous session ID'),
      'never'
    )
  }
  if (acpIsBackendReplacementReason(takeover?.replaces?.reason)) {
    options.replacedBackend = true
  }
}

const ACP_POISONED_SESSION_ITEM = 'poisoned-session'

export function acpPoisonedSessionItemId(
  agent: AgentType,
  sessionId: string,
  providerSessionId: string
): string {
  const identity = createLegacyProviderTimelineIdentityScheme({ agent, sessionId }).item({
    namespace: providerSessionId,
    key: { source: 'provider', value: ACP_POISONED_SESSION_ITEM },
    family: 'item',
    thread: providerSessionId
  })
  return agentJournalItemKey(identity)
}

export function acpPoisonedSessionRow(providerSessionId: string): ProviderTimelineEvent {
  return {
    type: 'item.update',
    item: ACP_POISONED_SESSION_ITEM,
    body: { kind: 'status', text: '', presentation: 'poisoned-session' },
    join: { thread: providerSessionId, scope: AGENT_JOURNAL_THREAD_SCOPE }
  }
}

/** The chat's saved provider session to reopen, with what its journal says about it. */
export function resolveAcpLaunchResume(input: {
  agent: AgentType
  sessionId: string
  dialect: AcpDialect
  providerHandleChain: AgentSessionProviderHandleChain
  readJournal: (sessionId: string) => JournalLoad | null
}): AcpStructuredLaunch['resume'] {
  const { agent, sessionId, readJournal, providerHandleChain } = input
  const head = agentSessionProviderHandleChainHead(providerHandleChain)
  if (!head) {
    return null
  }
  const poisoned =
    input.dialect.replacesPoisonedSession !== undefined &&
    journalHasItem(
      readJournal,
      sessionId,
      acpPoisonedSessionItemId(agent, sessionId, head.handle.nativeId)
    )
  return {
    sessionId: head.handle.nativeId,
    key: agentSessionProviderHandleKey(head.handle),
    ...(head.handle.resumeCursor ? { cursor: head.handle.resumeCursor } : {}),
    ...(poisoned ? { poisoned: true } : {}),
    ...(providerHandleChain.some(({ replaces }) => acpIsBackendReplacementReason(replaces?.reason))
      ? { backendReplaced: true }
      : {}),
    mayBeUnsaved: () =>
      head.origin === 'created' && nothingExchangedOn(readJournal, sessionId, head.handle.nativeId),
    unannouncedLosses: () => acpUnannouncedLosses(readJournal, sessionId, providerHandleChain)
  }
}

function journalHasItem(
  readJournal: (sessionId: string) => JournalLoad | null,
  sessionId: string,
  itemId: string
): boolean {
  try {
    return readJournal(sessionId)?.state.items.has(itemId) ?? false
  } catch {
    return false
  }
}

export function acpSessionNotRestoredItem(lostKey: string): string {
  return `session-not-restored:${lostKey}`
}

export function acpSessionNotRestoredRow(
  lostKey: string,
  providerSessionId: string,
  agentName: string,
  reason: string
): ProviderTimelineEvent[] {
  return [
    {
      type: 'item.update',
      item: acpSessionNotRestoredItem(lostKey),
      body: {
        kind: 'status',
        tone: 'warning',
        ...agentSessionFailureWords(
          agentSessionFailureFact(
            acpIsBackendReplacementReason(reason) ? 'sessionBackendChanged' : 'sessionNotRestored'
          ),
          { surface: 'row', agentName }
        )
      },
      join: { thread: providerSessionId }
    }
  ]
}

/** Retry missing loss-warning rows on successful starts; unreadable journals suppress new warnings. */
export function acpUnannouncedLosses(
  readJournal: (sessionId: string) => JournalLoad | null,
  sessionId: string,
  chain: AgentSessionProviderHandleChain
): { key: string; reason: string }[] {
  const lost = chain.flatMap(({ replaces }) =>
    replaces &&
    (replaces.reason === 'restore-failed' || acpIsBackendReplacementReason(replaces.reason))
      ? [{ key: replaces.key, reason: replaces.reason }]
      : []
  )
  if (lost.length === 0) {
    return []
  }
  let load: JournalLoad | null
  try {
    load = readJournal(sessionId)
  } catch {
    return []
  }
  if (!load) {
    return lost
  }
  if (load.damage || load.newer) {
    return []
  }
  const written = new Set<string>()
  for (const itemId of load.state.items.keys()) {
    const identity = parseAgentJournalItemKey(itemId)
    const spelled =
      identity?.provider === 'legacy' ? spelledProviderTimelineItemKey(identity.recordId) : null
    if (spelled !== null) {
      written.add(spelled)
    }
  }
  // Warnings survive even if the replacement session that wrote them is superseded.
  return lost.filter(
    ({ key }) => !written.has(providerTimelineKeyPart(acpSessionNotRestoredItem(key)))
  )
}
