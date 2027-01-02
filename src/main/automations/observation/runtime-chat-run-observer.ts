import { structuredAgentSessionTurnFailureLine } from '#shared/agent-session/requests/structured-agent-session-turn-failure'
import { agentSessionFailureFact } from '#shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureSentence } from '#shared/agent-session/failures/agent-session-failure-words'
import {
  automationRunResultNotRecorded,
  resolveChatAutomationRun,
  withProviderDetail
} from './automation-chat-run-observation'

import type { Automation } from '#shared/automations/automation-definition'
import type { AutomationRun } from '#shared/automations/history/automation-run'
import { automationRunFailure } from '#shared/automations/history/automation-run-failure-copy'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  observeStructuredSend,
  structuredSendEvidenceChanged,
  type StructuredSendObservationHost
} from '../../native-chat/agent-session-wire/delivery/structured-agent-session-send-observation'
import { structuredAgentSessionSendTurn } from '#shared/structured-agent-session-send-turn'
import type { AgentJournalSubmission } from '#shared/agent-session/journal/agent-session-journal-types'
import type { AutomationRunCompletionObservation } from './run-completion-watcher'
import { ChatRunWatchClock, type ChatRunInputWait } from './chat-run-watch-clock'
import { createAutomationChatRunNoticeWatcher } from './automation-chat-run-notice-watcher'
import { createLimitFollower, reportLimitRun, sendTakenBack } from './limit-continuation'
import { ownerNoticeDatabaseLoading, runtimeNoticeDeps } from './automation-run-owner-notice'

export const OBSERVE_DEADLINE_MS = 6 * 60 * 60 * 1000

/** `observeChatPromptReply`'s notice-enabled watch: only built for an automation run. */
type ChatPromptReplyWatch = ChatRunInputWait & {
  notice?: {
    run: Pick<AutomationRun, 'id' | 'automationId' | 'title' | 'chatSessionId' | 'startedBy'>
    automation: Pick<Automation, 'name' | 'bot'> | undefined
    quietMs?: number
  }
}

/** Resolves when the turn answering `messageId` settles. `sentByRunId`: the run that sent the
 *  prompt itself under its run-derived id, so its chat's idle turn end can settle it. */
export async function observeChatPromptReply(
  runtime: TopoRuntimeService,
  target: {
    sessionId: string
    messageId: string
    agent: string
    deadlineAt: number
    sentByRunId?: string
  },
  signal: AbortSignal,
  inputWait: ChatPromptReplyWatch = {}
): Promise<AutomationRunCompletionObservation> {
  await runtime.parts.chatHost.ensureStructuredAgentSessionHost()
  const host = getStructuredAgentSessionHost()
  if (!host) {
    throw new Error('Chat session unavailable')
  }
  const { sessionId, messageId, agent, sentByRunId } = target
  const sentByRun = sentByRunId !== undefined
  if (inputWait.notice) {
    await ownerNoticeDatabaseLoading(
      inputWait.notice.run,
      inputWait.notice.automation,
      runtime.parts.bots.records.list()
    )
  }
  const reportLimit = (
    result: AutomationRunCompletionObservation,
    way: NonNullable<ReturnType<typeof createLimitFollower>['followed']>
  ): void => {
    const outcome =
      result.status === 'completed'
        ? 'completed'
        : result.errorCode === 'agentNoResultWithin6h'
          ? 'timed_out'
          : 'failed'
    void runtime.parts.host
      .openAgentSessionRecordStore()
      .then((store) =>
        reportLimitRun(store.getConversation(sessionId)?.provider, 'chat', outcome, way)
      )
      .catch(() => {})
  }
  return new Promise((resolve, reject) => {
    let release: (() => void) | undefined
    let stopTurnEnds: (() => void) | undefined
    const state: ChatRunState = { settled: false, turnItemId: null }
    let epoch = ''
    let clock: ChatRunWatchClock | undefined
    const limit = createLimitFollower(host, sessionId)
    let stopLimit: (() => void) | undefined
    const noticeWatcher = inputWait.notice
      ? createAutomationChatRunNoticeWatcher({
          run: inputWait.notice.run,
          sessionId,
          automation: inputWait.notice.automation,
          bots: runtime.parts.bots.records.list(),
          host,
          deps: runtimeNoticeDeps(runtime),
          getTurnItemId: () => state.turnItemId,
          quietMs: inputWait.notice.quietMs
        })
      : undefined
    const finish = (result?: AutomationRunCompletionObservation, error?: unknown): void => {
      if (state.settled) {
        return
      }
      state.settled = true
      clock?.stop()
      noticeWatcher?.dispose()
      signal.removeEventListener('abort', abort)
      release?.()
      stopTurnEnds?.()
      stopLimit?.()
      if (result && limit.followed) {
        reportLimit(result, limit.followed)
      }
      if (error) {
        reject(error)
      } else {
        resolve(result!)
      }
    }
    const abort = (): void => finish(undefined, new Error('request_aborted'))
    clock = new ChatRunWatchClock(target.deadlineAt, inputWait, finish, () => ({
      status: 'dispatch_failed',
      ...automationRunFailure('agentNoResultWithin6h', { agent })
    }))
    const reread = createChatRunReader({
      host,
      sessionId,
      originalId: messageId,
      agent,
      sentByRun,
      limit,
      state,
      finish,
      noticeWatcher,
      reportInputRequest: (request) => clock?.report(request),
      armDeadline: (since) =>
        clock?.followLimit(
          since === null || since === undefined ? since : since + OBSERVE_DEADLINE_MS
        )
    })
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) {
      abort()
      return
    }
    stopLimit = host.usageLimitContinue.onDispositionChange((id) => {
      if (!id || id === sessionId) {
        reread()
      }
    })
    // A chat's turn end is when an unmatched run's chat goes idle.
    stopTurnEnds = sentByRun
      ? host.subscribeTurnCompletions({
          id: `automation-run:${sentByRunId}`,
          emit: (event) => {
            if (event.type === 'completion' && event.completion.sessionId === sessionId) {
              reread()
            }
          }
        })
      : undefined
    release = host.observeConversationPublications(sessionId, {
      next: (hint) => {
        if (state.settled) {
          return
        }
        if (hint.kind === 'end') {
          finish(undefined, new Error('Chat session host stopped'))
          return
        }
        // Decided as each change arrives, so one that lands during a read always leads to another.
        const changed = structuredSendEvidenceChanged(hint, epoch)
        epoch = hint.cursor?.epoch ?? ''
        if (changed) {
          reread()
        }
        noticeWatcher?.onPublication(hint.kind, hint.commit?.publication)
      },
      error: (error) => finish(undefined, error)
    })
    if (state.settled) {
      release()
    }
  })
}

type ChatRunState = { settled: boolean; turnItemId: string | null }

function chatRunDeadlineSince(
  followed: ReturnType<typeof createLimitFollower>['followed'],
  submission: ReturnType<typeof resolveChatAutomationRun>['submission']
): number | undefined {
  return followed ? (submission?.handedOverAt ?? submission?.submittedAt ?? Date.now()) : undefined
}

/** Another message in the turn shares its usage, which the run's own snapshot can't show. */
async function isSoleInput(
  host: StructuredSendObservationHost,
  sessionId: string,
  submission: AgentJournalSubmission,
  turnItemId: string | undefined
): Promise<boolean> {
  const { clientMessageId, payloadFingerprint: fingerprint } = submission
  const observed = await observeStructuredSend(
    host,
    { sessionId, clientMessageId },
    { caller: 'automation-watch', withoutToolOutput: true }
  ).catch(() => null)
  const placed =
    observed && structuredAgentSessionSendTurn(observed.journal, { clientMessageId, fingerprint })
  return placed?.kind === 'turn' && placed.itemId === turnItemId
}

function createChatRunReader({
  host,
  sessionId,
  originalId,
  agent,
  sentByRun,
  limit,
  state,
  finish,
  noticeWatcher,
  reportInputRequest,
  armDeadline
}: {
  host: NonNullable<ReturnType<typeof getStructuredAgentSessionHost>>
  sessionId: string
  originalId: string
  agent: string
  sentByRun: boolean
  limit: ReturnType<typeof createLimitFollower>
  state: ChatRunState
  finish: (result?: AutomationRunCompletionObservation, error?: unknown) => void
  noticeWatcher: ReturnType<typeof createAutomationChatRunNoticeWatcher> | undefined
  reportInputRequest: (request: Parameters<ChatRunWatchClock['report']>[0]) => void
  armDeadline: (resumedAt?: number | null) => void
}) {
  let reading = false
  let dirty = false
  let messageId = originalId
  let submissionId = messageId
  const read = async (): Promise<void> => {
    if (state.settled) {
      return
    }
    if (reading) {
      return
    }
    reading = true
    try {
      do {
        dirty = false
        const current = () => !state.settled && !dirty
        const snapshot = await host.reads.automationRun(sessionId, messageId, [submissionId])
        if (!current()) {
          continue
        }
        const queued = await host.reads.queuedSendAnswer(sessionId, messageId)
        if (!current()) {
          continue
        }
        const { submission, turnItem, observation, inputRequest } = resolveChatAutomationRun(
          snapshot,
          messageId,
          agent,
          queued
        )
        // The snapshot was read without this handed-over message's id, so it may lack its turn.
        if (submission && submission.clientMessageId !== submissionId) {
          submissionId = submission.clientMessageId
          dirty = true
          continue
        }
        // A dispatched run's prompt was already taken, so a chat without it holds a run sent before
        // prompts had derived ids. Decide only once the chat is idle, so a running turn can finish.
        if (sentByRun && !submission && !queued) {
          const work = await host.currentWork(sessionId)
          if (!current()) {
            continue
          }
          if (!work || (!work.working() && !work.hasActionablePrompt())) {
            finish({ status: 'dispatch_failed', ...automationRunResultNotRecorded(agent) })
            return
          }
          continue
        }
        if (submission) {
          const prevTurnItemId = state.turnItemId
          state.turnItemId = turnItem?.itemId ?? null
          if (!observation && state.turnItemId && state.turnItemId !== prevTurnItemId) {
            noticeWatcher?.onTurnChanged()
          }
        }
        if (observation?.status === 'dispatch_failed') {
          const next = await limit.after(turnItem?.itemId, submissionId)
          if (!current()) {
            continue
          }
          if (next === 'waiting') {
            armDeadline(null)
            continue
          }
          if (next) {
            messageId = submissionId = next.clientMessageId
            dirty = true
            continue
          }
          if (!turnItem && limit.lastTurn && limit.followed) {
            // A refused Continue says nothing about whether the original prompt ran.
            const { items } = await (
              await host.journalReads(sessionId)
            ).requestFailure('turn', limit.lastTurn)
            if (current()) {
              const error =
                structuredAgentSessionTurnFailureLine(items, limit.lastTurn) ??
                agentSessionFailureSentence(
                  agentSessionFailureFact('usageLimitReached', { usageLimit: {} }),
                  'row'
                )
              finish({ status: 'dispatch_failed', error })
            }
            continue
          }
        }
        if (!observation) {
          if (!turnItem && (await sendTakenBack(host, snapshot, submissionId))) {
            const failure = automationRunFailure('agentDidNotComplete', { agent })
            finish({ status: 'dispatch_failed', ...failure })
            return
          }
          reportInputRequest(inputRequest)
          armDeadline(chatRunDeadlineSince(limit.followed, submission))
          continue
        }
        const { claudeChatTurn, ...ended } = await withProviderDetail(
          observation,
          turnItem,
          host,
          sessionId
        )
        const ownsUsage =
          claudeChatTurn &&
          !limit.followed &&
          submission &&
          (await isSoleInput(host, sessionId, submission, turnItem?.itemId))
        if (!current()) {
          continue
        }
        finish(ownsUsage ? { ...ended, claudeChatTurn } : ended)
        return
      } while (dirty && !state.settled)
    } catch (error) {
      if (!dirty) {
        finish(undefined, error)
      }
    } finally {
      reading = false
      if (dirty && !state.settled) {
        queueMicrotask(() => void read())
      }
    }
  }
  const reread = (): void => {
    dirty = true
    queueMicrotask(() => void read())
  }
  return reread
}
