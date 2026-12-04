import { resolveChatAutomationRun } from './automation-chat-run-observation'
export { chatAutomationRunObservation } from './automation-chat-run-observation'
import type { JournalPublication } from '../native-chat/agent-session-wire/host/structured-agent-session-conversations'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { ChatRunWatchClock, type ChatRunInputWait } from './chat-run-watch-clock'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import {
  readAgentJournalTurn,
  readAgentJournalTurnOutcome
} from '../../shared/agent-session/lifecycle/agent-session-turn-record'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readAutomationRunReceipt } from './automation-run-receipt'
import type { AutomationRunCompletionObservation } from './run-completion-watcher'
import { tuiAgentDisplayName } from '../../shared/agent-launch/catalog/tui-agent-display-names'

const OBSERVE_DEADLINE_MS = 6 * 60 * 60 * 1000

export async function observeAutomationChatRun(
  runtime: TopoRuntimeService,
  run: AutomationRun,
  signal: AbortSignal,
  inputWait: Omit<ChatRunInputWait, 'waitingSince'> = {}
): Promise<AutomationRunCompletionObservation> {
  if (!run.chatSessionId) {
    throw new Error('Chat session unavailable')
  }
  const store = await runtime.openAgentSessionRecordStore()
  const receipt = readAutomationRunReceipt(store, run)
  const agent =
    tuiAgentDisplayName(store.getConversation(run.chatSessionId)?.provider ?? 'Agent') ?? 'Agent'
  if (
    receipt?.kind !== 'chat' ||
    receipt.sessionId !== run.chatSessionId ||
    !receipt.messageId ||
    !receipt.accepted
  ) {
    return {
      status: 'dispatch_failed',
      error: `${agent} could not confirm this run's prompt. Open the chat before running again.`
    }
  }
  return observeChatPromptReply(
    runtime,
    {
      sessionId: run.chatSessionId,
      messageId: receipt.messageId,
      agent,
      // Time spent waiting on the user does not count against the watch.
      deadlineAt: (run.dispatchedAt ?? run.createdAt) + OBSERVE_DEADLINE_MS + (run.inputWaitMs ?? 0)
    },
    signal,
    {
      ...inputWait,
      ...(run.status === 'waiting_for_input' && run.waitingForInput
        ? { waitingSince: run.waitingForInput.since }
        : {})
    }
  )
}

/** Resolves when the turn answering `messageId` settles, with the assistant text of that turn. */
export async function observeChatPromptReply(
  runtime: TopoRuntimeService,
  target: { sessionId: string; messageId: string; agent: string; deadlineAt: number },
  signal: AbortSignal,
  inputWait: ChatRunInputWait = {}
): Promise<AutomationRunCompletionObservation> {
  await runtime.ensureStructuredAgentSessionHost()
  const host = getStructuredAgentSessionHost()
  if (!host) {
    throw new Error('Chat session unavailable')
  }
  const { sessionId, messageId, agent } = target
  return new Promise((resolve, reject) => {
    let release: (() => void) | undefined
    let settled = false
    let reading = false
    let dirty = false
    let fingerprint = ''
    let source: JournalPublication['source'] = null
    let currentJournal: JournalPublication['journal'] = null
    let cursor: JournalPublication['cursor']
    let revision = 0
    let submissionId = messageId
    let providerItemId: string | null = null
    let turnItemId: string | null = null
    let clock: ChatRunWatchClock | undefined
    const finish = (result?: AutomationRunCompletionObservation, error?: unknown): void => {
      if (settled) {
        return
      }
      settled = true
      source = null
      currentJournal = null
      cursor = undefined
      clock?.stop()
      signal.removeEventListener('abort', abort)
      release?.()
      if (error) {
        reject(error)
      } else {
        resolve(result!)
      }
    }
    const abort = (): void => finish(undefined, new Error('request_aborted'))
    clock = new ChatRunWatchClock(target.deadlineAt, inputWait, finish, () => ({
      status: 'dispatch_failed',
      error: `${agent} did not report a result within 6 hours. Open the chat before running again.`
    }))
    const interest = (): string => {
      const journal = currentJournal
      const card = journal?.queuedMessages.get(messageId)
      const entry = journal?.submission(card?.consumedAs ?? submissionId)
      const root = turnItemId ? journal?.item(journal.canonicalItemId(turnItemId)) : null
      const turn = root ? readAgentJournalTurn(root.body) : null
      return JSON.stringify([
        card?.state,
        card?.consumedAs,
        entry?.clientMessageId,
        entry?.dispatchState,
        entry?.providerItemId,
        entry?.answeredInTurn,
        root && turn
          ? [root.itemId, turn.userItemId, turn.state, readAgentJournalTurnOutcome(turn)]
          : null
      ])
    }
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
          const version = revision
          const readingSource = source
          const current = () => !settled && version === revision && readingSource === source
          const snapshot = await host.journalCurrentRead(sessionId, [submissionId, messageId])
          if (!current()) {
            continue
          }
          const queued = await host.queuedSendAnswer(sessionId, messageId)
          if (!current()) {
            continue
          }
          const { submission, turnItem, observation, inputRequest } = resolveChatAutomationRun(
            snapshot,
            messageId,
            agent,
            queued
          )
          if (submission) {
            submissionId = submission.clientMessageId
            providerItemId = submission.providerItemId
            turnItemId = turnItem?.itemId ?? null
          }
          fingerprint = interest()
          if (observation) {
            finish(observation)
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
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) {
      abort()
      return
    }
    release = host.observeConversationPublications(sessionId, {
      next: (hint) => {
        if (settled) {
          return
        }
        if (hint.kind === 'end') {
          finish(undefined, new Error('Chat session host stopped'))
          return
        }
        currentJournal = hint.journal
        const semantic = interest()
        const rows = hint.rows
        const currentCursor = cursor
        const contiguous =
          currentCursor &&
          hint.cursor?.epoch === currentCursor.epoch &&
          rows?.every(
            (row, i) =>
              row.epoch === currentCursor.epoch && row.seq === currentCursor.sequence + i + 1
          ) &&
          hint.cursor.sequence === currentCursor.sequence + rows.length
        const linked = rows?.some((row) => {
          if (row.kind === 'submission') {
            return row.queuedMessageId === messageId && row.clientMessageId !== submissionId
          }
          const mutations = row.kind === 'lifecycle-batch' ? row.mutations : [row]
          return mutations.some((item) => {
            if (item.kind !== 'item') {
              return false
            }
            const turn = readAgentJournalTurn(item.body)
            return (
              (item.body.kind === 'message' && item.body.role === 'user') ||
              item.body.kind === 'question' ||
              item.body.kind === 'approval' ||
              (turn &&
                !turnItemId &&
                !item.agentId &&
                (turn.userItemId === providerItemId ||
                  turn.userItemId === agentJournalSubmissionKey(submissionId)))
            )
          })
        })
        const changed =
          source !== hint.source ||
          hint.kind !== 'commit' ||
          !contiguous ||
          semantic !== fingerprint ||
          linked
        source = hint.source
        cursor = hint.cursor
        fingerprint = semantic
        if (changed) {
          revision++
          dirty = true
          queueMicrotask(() => void read())
        }
      },
      error: (error) => finish(undefined, error)
    })
    if (settled) {
      release()
    }
  })
}
