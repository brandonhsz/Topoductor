import type { RuntimeTerminalSend } from '../../../../../../shared/runtime-terminal-send-contract'
import type { TopoRuntimeService } from '../../../../topo-runtime'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import {
  formatTopoSessionAddress,
  isTopoSessionId
} from '../../../../../../shared/topo-session-address'
import { canonicalTopoSessionId } from '../../../../orchestration/addressing/session-lineage/canonical-topo-session-id'
import {
  topoSessionIdOrHandle,
  resolveDispatchAssigneeParty
} from '../../../../orchestration/addressing/orchestration-party'
import { buildDispatchPreamble } from '../../../../orchestration/workers/launch/worker-dispatch-preamble'
import { resolveDeliveryRunsInAntigravity } from '../../../../orchestration/workers/launch/orchestration-cli-command'
import { sendAgentTurn } from '../../../../orchestration/turn-delivery/send-agent-turn'
import { createWorkerBriefWriteGuard } from '../../../../terminal/wait/launched-agent-write-guard'
import { sendStructuredWorkerPreamble } from '../structured-workers/orchestration-structured-worker-session'
import { chatAssigneeOf } from '../chat-assignee-admission'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { sendChatTask, type ChatTaskDelivery } from '../chat-task-delivery'
import { dispatchTaskSource } from '../../../../orchestration/coordinator/dispatch/dispatch-task-source'
import type { AgentMessageSource } from '../../../../../../shared/agent-session/agent-session-message-source'
import type { WorkerTurnStartObservation } from './worker-start-turn-observation'
import type { createStructuredWorkerSessionForWorktree } from './worker-topology'

type StructuredSession = Awaited<ReturnType<typeof createStructuredWorkerSessionForWorktree>> | null

/** Teach every worker the same verbs; vary only identity/surface wording and transport.
 * PTY writes return queued/accepted; structured turns may stay held while agents start. Unobserved starts remain unknown, never torn down.
 * Busy chat tasks queue as cards, like input waiting in busy terminals. */
export async function deliverWorkerDispatchPreamble(args: {
  runtime: TopoRuntimeService
  db: OrchestrationDb
  structuredSession: StructuredSession
  terminalHandle: string
  dispatchId: string
  dispatchDepth: number
  runId: string
  taskId: string
  taskSpec: string
  coordinatorHandle: string
  devMode: boolean | undefined
  requestId: string
  /** The agent this worker start launched into `terminalHandle`; absent for a caller's terminal. */
  launchedAgent?: string | null
  /** The caller's readiness budget; a structured worker's start counts against it. */
  readinessTimeoutMs?: number
}): Promise<{
  prompt?: RuntimeTerminalSend['prompt']
  structuredTurnStart?: WorkerTurnStartObservation
}> {
  const { runtime, structuredSession, terminalHandle } = args
  // A reused structured worker is a chat too, though its handle is not a Topo session ID.
  const chat = structuredSession
    ? null
    : chatAssigneeOf(resolveDispatchAssigneeParty(terminalHandle, args.db))
  const runsInAntigravity = await resolveDeliveryRunsInAntigravity(runtime, terminalHandle, {
    recheckLiveForeground: !chat && !structuredSession && !args.launchedAgent,
    fallbackAgent: args.launchedAgent ?? structuredSession?.identity.agent
  })
  const preamble = buildDispatchPreamble({
    // Only depth gates nesting; resolve structured callers' workspace so they can dispatch like PTY workers.
    canDispatchSubWorkers: args.dispatchDepth < runtime.getNestedWorkerMaxDepth(),
    taskId: args.taskId,
    dispatchId: args.dispatchId,
    taskSpec: args.taskSpec,
    coordinatorHandle: topoSessionIdOrHandle(args.coordinatorHandle, args.db),
    // Its mailbox stays keyed by the handle; its commands name its Topo session ID, which binds to it.
    workerHandle:
      structuredSession && isTopoSessionId(structuredSession.identity.sessionId)
        ? formatTopoSessionAddress(canonicalTopoSessionId(structuredSession.identity.sessionId))
        : chat
          ? formatTopoSessionAddress(chat)
          : terminalHandle,
    devMode: args.devMode,
    cliCommand: runtime.getTerminalOrchestrationCliCommand(terminalHandle),
    runsInAntigravity,
    unreadMail: args.db.getLatestUnreadMessageSequence(`dispatch:${args.dispatchId}`) !== undefined
  })
  if (chat) {
    const dispatch = args.db.getDispatchContextById(args.dispatchId)
    if (!dispatch) {
      throw new OrchestrationError(
        'dispatch_not_found',
        `Dispatch ${args.dispatchId} was not found.`
      )
    }
    const from = workerTaskSource(args)
    const delivery = await sendChatTask({ db: args.db, dispatch, from, preamble })
    return { structuredTurnStart: chatTaskTurnStart(delivery) }
  }
  if (structuredSession) {
    const delivery = await sendStructuredWorkerPreamble({
      host: structuredSession.host,
      sessionId: structuredSession.identity.sessionId,
      dispatchId: args.dispatchId,
      preamble,
      from: workerTaskSource(args),
      ...(args.readinessTimeoutMs === undefined ? {} : { budgetMs: args.readinessTimeoutMs })
    })
    return {
      structuredTurnStart:
        delivery === 'accepted'
          ? { verdict: 'observed' }
          : {
              verdict: 'unobserved',
              reason:
                'The dispatch preamble was accepted, but the agent had not started to take it. It ' +
                'is delivered when the agent starts; if the worker then reports, this Dispatch ' +
                'settles normally.'
            }
    }
  }
  // A shell back at its prompt also reads as ready, so the brief needs the agent found in front.
  const briefGuard = createWorkerBriefWriteGuard(runtime, args.launchedAgent, !!args.launchedAgent)
  try {
    const sent = await sendAgentTurn({
      kind: 'terminal',
      runtime,
      handle: terminalHandle,
      ...(briefGuard ? { beforeWrite: briefGuard.beforeWrite } : {}),
      turn: { purpose: 'dispatch-preamble', body: preamble, operationId: args.requestId }
    })
    return { prompt: sent.prompt }
  } finally {
    briefGuard?.dispose()
  }
}

function chatTaskTurnStart(delivery: ChatTaskDelivery): WorkerTurnStartObservation {
  switch (delivery) {
    case 'accepted':
      return { verdict: 'observed' }
    case 'pending':
      return {
        verdict: 'unobserved',
        reason:
          "The task was accepted, but the chat's agent had not started to take it. If the worker " +
          'then reports, this Dispatch settles normally.'
      }
    case 'queued':
      return {
        verdict: 'unobserved',
        queued: true,
        reason:
          "The task is waiting as a card in the chat's queue and is sent when the queue reaches " +
          'it. If the worker then reports, this Dispatch settles normally. worker-abandon ' +
          'settles the Dispatch but does not remove the card from the chat.'
      }
  }
}

/** Who the task is from, for a worker whose chat shows the sender. */
function workerTaskSource(args: {
  runtime: TopoRuntimeService
  db: OrchestrationDb
  dispatchId: string
  runId: string
  taskId: string
  coordinatorHandle: string
}): AgentMessageSource {
  return dispatchTaskSource({
    db: args.db,
    dispatch: { id: args.dispatchId, run_id: args.runId, task_id: args.taskId },
    from: args.coordinatorHandle,
    senderSnapshot: (party, reported) =>
      args.runtime.orchestrationSenderNames.snapshotOf(party, reported)
  })
}
