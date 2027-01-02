import {
  automationInputWaitTimeoutMs,
  type AutomationRun,
  type AutomationRunInputRequestKind
} from '../../../shared/automations/history/automation-run'
import {
  automationRunFailure,
  type AutomationRunFailure
} from '../../../shared/automations/history/automation-run-failure-copy'
import type { AutomationRunObservationOptions } from './run-completion-watcher'
import { awakeNow } from '../../power/awake-clock'
import type { AutomationRunTerminalHost } from './runtime-terminal-run-observer'

/** Stay below the runtime's 2s fallback to avoid starting a foreground-process poll. */
export const AGENT_START_PROBE_TIMEOUT_MS = 250
/** How often a blocked agent is re-probed to learn the user answered. */
const INPUT_WAIT_POLL_INTERVAL_MS = 2_000
const AGENT_START_POLL_INTERVAL_MS = 250

export function isTerminalWaitTimeout(error: unknown): boolean {
  return error instanceof Error && error.message === 'timeout'
}

export function isGraphUnavailable(error: unknown): boolean {
  return error instanceof Error && error.message === 'runtime_unavailable'
}

export async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('request_aborted'))
      return
    }
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('request_aborted'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export function isHooksReviewPrompt(blockedReason: string): boolean {
  return (
    blockedReason === 'agent-hooks-review-prompt' || blockedReason === 'codex-hooks-review-prompt'
  )
}

export function inputRequestKindForBlockedReason(
  blockedReason: string
): AutomationRunInputRequestKind {
  if (isHooksReviewPrompt(blockedReason)) {
    return 'hooks_review'
  }
  if (blockedReason === 'agent-approval-prompt') {
    return 'approval'
  }
  return blockedReason.endsWith('interactive-prompt') ? 'question' : 'prompt'
}

export type InputWait = Pick<AutomationRunObservationOptions, 'onWaitingForInput'> & {
  timeoutMs: number
  /** A wait recorded before this observation (a restart): the timeout still counts from it. */
  recordedSince: number | null
}

export function createInputWait(
  run: AutomationRun | undefined,
  onWaitingForInput: InputWait['onWaitingForInput'],
  timeoutMs: number | undefined
): InputWait {
  return {
    onWaitingForInput,
    timeoutMs: timeoutMs ?? automationInputWaitTimeoutMs(undefined),
    recordedSince: run?.status === 'waiting_for_input' ? (run.waitingForInput?.since ?? null) : null
  }
}

/** A wait restored from before a restart needs a prompt answer: is it still blocked? */
export function restoredWaitProbeMs(wait: InputWait): number | null {
  return wait.recordedSince === null ? null : AGENT_START_PROBE_TIMEOUT_MS
}

/** The user answered while Topo was down. */
export function endRestoredWait(wait: InputWait): void {
  if (wait.recordedSince !== null) {
    wait.recordedSince = null
    wait.onWaitingForInput?.(null)
  }
}

/** Polls a blocked agent until it moves on, or fails the run once the wait times out. */
export async function waitWhileBlocked(
  runtime: AutomationRunTerminalHost,
  handle: string,
  signal: AbortSignal,
  blockedReason: string,
  wait: InputWait
): Promise<{ waitedMs: number } | { failure: AutomationRunFailure }> {
  const startedAt = Date.now()
  const since = wait.recordedSince ?? startedAt
  wait.recordedSince = null
  let reason = blockedReason
  wait.onWaitingForInput?.({ kind: inputRequestKindForBlockedReason(reason), since, detail: null })
  while (Date.now() < since + wait.timeoutMs) {
    await sleep(INPUT_WAIT_POLL_INTERVAL_MS, signal)
    let current: string | undefined
    try {
      const probe = await runtime.parts.input.waitForTerminal(handle, {
        condition: 'tui-idle',
        timeoutMs: AGENT_START_PROBE_TIMEOUT_MS,
        signal
      })
      current = probe.satisfied ? undefined : probe.blockedReason
    } catch (error) {
      if (
        isGraphUnavailable(error) &&
        !signal.aborted &&
        runtime.parts.window.canOpenRunTerminals()
      ) {
        continue
      }
      if (!isTerminalWaitTimeout(error)) {
        throw error
      }
    }
    if (!current) {
      wait.onWaitingForInput?.(null)
      return { waitedMs: Date.now() - startedAt }
    }
    if (inputRequestKindForBlockedReason(current) !== inputRequestKindForBlockedReason(reason)) {
      wait.onWaitingForInput?.({
        kind: inputRequestKindForBlockedReason(current),
        since,
        detail: null
      })
    }
    reason = current
  }
  // Hook-review copy keeps its own guidance and the stuck-tab cleanup keyed on it.
  return {
    failure: automationRunFailure(
      isHooksReviewPrompt(reason) ? 'hooksReviewBlocked' : 'inputWaitTimedOut'
    )
  }
}

/** Reuse runtime idle detection across sticky status, pane titles and ready shell prompts. */
export async function isTuiIdleSatisfiedNow(
  runtime: AutomationRunTerminalHost,
  handle: string,
  signal: AbortSignal
): Promise<boolean> {
  try {
    const wait = await runtime.parts.input.waitForTerminal(handle, {
      condition: 'tui-idle',
      timeoutMs: AGENT_START_PROBE_TIMEOUT_MS,
      signal
    })
    return wait.satisfied
  } catch (error) {
    if (isTerminalWaitTimeout(error)) {
      return false
    }
    throw error
  }
}

export async function waitForAgentStart(
  runtime: AutomationRunTerminalHost,
  handle: string,
  signal: AbortSignal,
  deadlineAt: number
): Promise<boolean> {
  while (awakeNow() < deadlineAt) {
    await sleep(AGENT_START_POLL_INTERVAL_MS, signal)
    if (!(await isTuiIdleSatisfiedNow(runtime, handle, signal))) {
      return true
    }
  }
  return false
}
