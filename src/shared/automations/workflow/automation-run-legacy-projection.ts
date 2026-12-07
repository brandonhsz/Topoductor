import type { AutomationRun } from '../history/automation-run'

/**
 * Clients older than workflows know neither `paused` nor `cancelled`; they read both as a
 * failed run whose error says what happened, and drop the step journal.
 */
export function projectAutomationRunForLegacyClient(run: AutomationRun): AutomationRun {
  if (run.status !== 'paused' && run.status !== 'cancelled' && !run.workflow) {
    return run
  }
  const { workflow: _workflow, ...rest } = run
  if (run.status === 'paused') {
    return {
      ...rest,
      status: 'dispatch_failed',
      error: `Workflow paused: ${run.error ?? 'a step failed'}. Update Topo to resume or cancel it.`
    }
  }
  return run.status === 'cancelled'
    ? { ...rest, status: 'dispatch_failed', error: run.error ?? 'Cancelled.' }
    : rest
}
