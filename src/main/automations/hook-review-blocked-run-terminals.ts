import type {
  AutomationDispatchResult,
  AutomationRun
} from '../../shared/automations/history/automation-run'
import { automationRunRecency } from '../../shared/automations/history/automation-session-reuse'
import { automationRunFailure } from '../../shared/automations/history/automation-run-failure-copy'
import type { Store } from '../persistence/loading-store/store'
import { runOwnHandle } from './automation-terminal-launch'
import {
  AGENT_HOOKS_REVIEW_BLOCKED_ERROR,
  type AutomationRunTerminalHost
} from './runtime-terminal-run-observer'

type HookReviewTerminalHost = Pick<
  AutomationRunTerminalHost,
  'getTerminalHandleForPaneKey' | 'waitForTerminal'
> & {
  getTerminalPtyIdForHandle(handle: string): string | null
  readTerminalClientUse(ptyId: string): 'used' | 'unused' | 'unknown'
  closeTerminal(handle: string): Promise<unknown>
}

async function isStillOnHookReview(
  runtime: HookReviewTerminalHost,
  handle: string
): Promise<boolean> {
  try {
    const wait = await runtime.waitForTerminal(handle, { condition: 'tui-idle', timeoutMs: 250 })
    return wait.blockedReason === 'agent-hooks-review-prompt'
  } catch {
    return false
  }
}

/** Earlier runs wait on the same hook review; keep only the newest stuck tab per automation. */
export async function closeEarlierHookReviewRunTerminals(
  deps: {
    store: Pick<Store, 'listAutomationRuns'>
    runtime: HookReviewTerminalHost
    markDispatchResult: (result: AutomationDispatchResult) => Promise<AutomationRun>
  },
  latest: AutomationRun
): Promise<void> {
  const { runtime } = deps
  const stale = deps.store
    .listAutomationRuns(latest.automationId)
    .filter(
      (run) =>
        (run.error === AGENT_HOOKS_REVIEW_BLOCKED_ERROR ||
          (run.status === 'waiting_for_input' && run.waitingForInput?.kind === 'hooks_review')) &&
        automationRunRecency(run) < automationRunRecency(latest)
    )
  for (const run of stale) {
    // Leave a pane that now holds another process, may have been used, or moved past the prompt.
    const handle = runOwnHandle(runtime, run)
    if (
      !handle ||
      !run.terminalPtyId ||
      runtime.readTerminalClientUse(run.terminalPtyId) !== 'unused' ||
      !(await isStillOnHookReview(runtime, handle))
    ) {
      continue
    }
    try {
      // Settle a still-waiting run first so its watcher does not report the closed tab as an exit.
      const waiting = run.status === 'waiting_for_input'
      if (waiting) {
        await deps.markDispatchResult({
          runId: run.id,
          status: 'dispatch_failed',
          ...automationRunFailure('hooksReviewBlocked')
        })
      }
      await runtime.closeTerminal(handle)
      await deps.markDispatchResult({
        runId: run.id,
        status: waiting ? 'dispatch_failed' : run.status,
        ...(waiting ? automationRunFailure('hooksReviewBlocked') : { error: run.error }),
        terminalSessionId: null,
        terminalPaneKey: null,
        terminalPtyId: null
      })
    } catch (error) {
      console.warn('[automations] could not close a run stuck on hook review:', error)
    }
  }
}

/** Fire-and-forget cleanup; a failure only leaves an extra stuck tab open. */
export function sweepEarlierHookReviewRunTerminals(
  deps: Omit<Parameters<typeof closeEarlierHookReviewRunTerminals>[0], 'markDispatchResult'> & {
    service: { markDispatchResult: (result: AutomationDispatchResult) => Promise<AutomationRun> }
  },
  latest: AutomationRun
): void {
  const { service, ...rest } = deps
  const markDispatchResult = (result: AutomationDispatchResult) =>
    service.markDispatchResult(result)
  void closeEarlierHookReviewRunTerminals({ ...rest, markDispatchResult }, latest).catch(
    (error: unknown) => {
      console.warn('[automations] hook-review tab cleanup failed:', error)
    }
  )
}
