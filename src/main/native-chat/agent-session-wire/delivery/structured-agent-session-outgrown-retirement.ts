// Replace a chat's agent the chat outgrew: before a send's handover, or after an account switch.

import type { AgentJournalSubmission } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentSessionClientDelivery } from '../publication/subscribers/structured-agent-session-client-delivery'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession
} from '../host/structured-agent-session-host-types'
import { retireOutgrownStructuredAgentSessionChild } from '../recovery/structured-agent-session-outgrown-child'
import {
  structuredAgentSessionLaunchPermission,
  structuredAgentSessionInputCompilerPermission
} from '../options/structured-agent-session-launch-permission'

type RetirementDeps = Parameters<typeof retireOutgrownStructuredAgentSessionChild>[2]

export type StructuredAgentSessionOutgrownRetirement = (
  sessionId: string,
  continuingId: string | undefined,
  next: AgentJournalSubmission | undefined,
  /** An account switch, told of a selection while `committed()` holds. */
  committed?: () => boolean
) => Promise<void>

export function createStructuredAgentSessionOutgrownRetirement(input: {
  deps: StructuredAgentSessionHostDeps
  sessions: ReadonlyMap<string, StructuredAgentSessionHostSession>
  retainedWork: (sessionId: string, continuingId?: string) => RetirementDeps['work']
  readStopping: StructuredAgentSessionClientDelivery['readStopping']
  stopOutgrownAgent: (sessionId: string) => Promise<void>
}): StructuredAgentSessionOutgrownRetirement {
  const { deps, sessions } = input
  return async (sessionId, continuingId, next, committed) => {
    // Defer retirement while personal Stop holds handover; its next step decides.
    const session = input.readStopping(sessionId) ? undefined : sessions.get(sessionId)
    await retireOutgrownStructuredAgentSessionChild(sessionId, session, {
      next,
      requiresModelTransitionRestart: (submission) =>
        session?.child?.phase === 'ready' &&
        deps.adapter.requiresModelTransitionRestart?.({
          sessionId,
          fence: session.child.fence,
          executionOptions: submission.options
        }) === true,
      work: input.retainedWork(sessionId, continuingId),
      launchPermission: async () => {
        const record = deps.store.getRecord(sessionId)
        return (
          structuredAgentSessionInputCompilerPermission(session?.journal, continuingId) ??
          (record ? structuredAgentSessionLaunchPermission(deps, record) : null)
        )
      },
      permissionRequiresAcquisition: (mode) =>
        structuredAgentSessionInputCompilerPermission(session?.journal, continuingId)
          ? true
          : (deps.adapter.permissionModeRequiresAcquisition?.(sessionId, mode) ??
            mode !== session?.child?.permissionMode),
      stopAgent: (sessionId) => {
        deps.store.requireWritableRecord(sessionId)
        return input.stopOutgrownAgent(sessionId)
      },
      launchAccountHome: async () => {
        const record = deps.store.getRecord(sessionId)
        return record ? ((await deps.launchAccountHome?.(record, 'identity')) ?? null) : null
      },
      launchAccountKey: () => deps.adapter.launchAccountKey?.(sessionId) ?? null,
      logger: deps.logger,
      ...(committed ? { accountSwitch: { committed } } : {})
    })
  }
}
