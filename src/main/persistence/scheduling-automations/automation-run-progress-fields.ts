import type {
  AutomationDispatchResult,
  AutomationRun
} from '../../../shared/automations/history/automation-run'

/** The run without its wait-for-input fields, which each update recomputes. */
export function withoutInputWait<T extends AutomationRun>(
  run: T
): Omit<T, 'waitingForInput' | 'inputWaitMs'> {
  const { waitingForInput: _wait, inputWaitMs: _waitMs, ...rest } = run
  return rest
}

/** Dispatch time, wait-for-input and workflow fields after `result`; a finished wait extends the
 *  watch deadline by its length. */
export function automationRunProgressFields(
  previous: AutomationRun,
  result: AutomationDispatchResult,
  now: number
): Pick<AutomationRun, 'dispatchedAt' | 'waitingForInput' | 'inputWaitMs' | 'workflow'> {
  const previousWait = previous.waitingForInput
  const waiting = result.status === 'waiting_for_input'
  const waitingForInput = waiting ? (result.waitingForInput ?? previousWait ?? null) : null
  const inputWaitMs =
    (previous.inputWaitMs ?? 0) +
    (previousWait && !waiting ? Math.max(0, now - previousWait.since) : 0)
  return {
    dispatchedAt:
      result.status === 'dispatched' && previous.status !== 'waiting_for_input'
        ? (result.dispatchedAt ?? now)
        : previous.dispatchedAt,
    ...(waitingForInput ? { waitingForInput } : {}),
    ...(inputWaitMs > 0 ? { inputWaitMs } : {}),
    ...(result.workflow ? { workflow: result.workflow } : {})
  }
}
