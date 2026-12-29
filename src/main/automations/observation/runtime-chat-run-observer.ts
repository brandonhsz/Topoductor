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
import { structuredSendEvidenceChanged } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-send-observation'
import type { AutomationRunCompletionObservation } from './run-completion-watcher'
import { ChatRunWatchClock, type ChatRunInputWait } from './chat-run-watch-clock'
import { createAutomationChatRunNoticeWatcher } from './automation-chat-run-notice-watcher'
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
  return new Promise((resolve, reject) => {
    let release: (() => void) | undefined
    let stopTurnEnds: (() => void) | undefined
    let settled = false
    let reading = false
    let dirty = false
    let epoch = ''
    let submissionId = messageId
    let turnItemId: string | null = null
    let clock: ChatRunWatchClock | undefined
    const noticeWatcher = inputWait.notice
      ? createAutomationChatRunNoticeWatcher({
          run: inputWait.notice.run,
          sessionId,
          automation: inputWait.notice.automation,
          bots: runtime.parts.bots.records.list(),
          host,
          deps: runtimeNoticeDeps(runtime),
          getTurnItemId: () => turnItemId,
          quietMs: inputWait.notice.quietMs
        })
      : undefined
    const finish = (result?: AutomationRunCompletionObservation, error?: unknown): void => {
      if (settled) {
        return
      }
      settled = true
      clock?.stop()
      noticeWatcher?.dispose()
      signal.removeEventListener('abort', abort)
      release?.()
      stopTurnEnds?.()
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
    const read = async (): Promise<void> => {
      if (settled) {
        return
      }
      if (reading) {
        return
      }
      reading = true
      try {
        do {
          dirty = false
          const current = () => !settled && !dirty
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
            const prevTurnItemId = turnItemId
            turnItemId = turnItem?.itemId ?? null
            if (!observation && turnItemId && turnItemId !== prevTurnItemId) {
              noticeWatcher?.onTurnChanged()
            }
          }
          if (observation) {
            finish(await withProviderDetail(observation, turnItem, host, sessionId))
            return
          }
          clock?.report(inputRequest)
        } while (dirty && !settled)
      } catch (error) {
        if (!dirty) {
          finish(undefined, error)
        }
      } finally {
        reading = false
        if (dirty && !settled) {
          queueMicrotask(() => void read())
        }
      }
    }
    const reread = (): void => {
      dirty = true
      queueMicrotask(() => void read())
    }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) {
      abort()
      return
    }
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
        if (settled) {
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
    if (settled) {
      release()
    }
  })
}
