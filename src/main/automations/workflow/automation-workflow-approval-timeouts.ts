import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { activeAutomationStepIndex } from '../../../shared/automations/workflow/automation-run-workflow'

const MAX_TIMER_MS = 2 ** 31 - 1

/** One timer per run waiting at an approval step with a deadline; the deadline itself is durable on the run. */
export class AutomationWorkflowApprovalTimeouts {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private disposed = false

  constructor(
    private readonly expire: (run: AutomationRun) => void,
    private readonly now: () => number
  ) {}

  schedule(run: AutomationRun): void {
    this.clear(run.id)
    const index = run.workflow ? activeAutomationStepIndex(run.workflow) : -1
    const deadlineAt = index >= 0 ? run.workflow?.records[index]?.deadlineAt : null
    if (this.disposed || !deadlineAt) {
      return
    }
    const timer = setTimeout(
      () => {
        this.timers.delete(run.id)
        this.expire(run)
      },
      Math.min(Math.max(0, deadlineAt - this.now()), MAX_TIMER_MS)
    )
    timer.unref?.()
    this.timers.set(run.id, timer)
  }

  clear(runId: string): void {
    const timer = this.timers.get(runId)
    if (timer) {
      clearTimeout(timer)
      this.timers.delete(runId)
    }
  }

  restart(): void {
    this.disposed = false
  }

  dispose(): void {
    this.disposed = true
    for (const timer of this.timers.values()) {
      clearTimeout(timer)
    }
    this.timers.clear()
  }
}
