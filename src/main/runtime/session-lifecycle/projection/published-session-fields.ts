import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'

export type PublishedSessionSource = Pick<AgentStatusEntry, 'executionHost' | 'topoSessionId'> & {
  providerSession?: AgentStatusEntry['providerSession'] | null
}

/** The conversation a published status names, with what runs it. */
export function publishedSessionFields(
  source: PublishedSessionSource | null | undefined
): Pick<AgentStatusEntry, 'providerSession' | 'executionHost' | 'topoSessionId'> {
  return source?.providerSession
    ? {
        providerSession: source.providerSession,
        ...(source.executionHost ? { executionHost: source.executionHost } : {}),
        ...(source.topoSessionId !== undefined ? { topoSessionId: source.topoSessionId } : {})
      }
    : {}
}

/** Replaces published session fields on `status`, clearing stale executionHost and topoSessionId. */
export function replacePublishedSessionFields(
  status: AgentStatusEntry,
  source: PublishedSessionSource | null | undefined
): AgentStatusEntry {
  const next = { ...status }
  delete next.providerSession
  delete next.executionHost
  delete next.topoSessionId
  return { ...next, ...publishedSessionFields(source) }
}
