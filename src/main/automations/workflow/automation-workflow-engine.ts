import {
  isFinalAutomationRunStatus,
  type AutomationDispatchResult,
  type AutomationRun,
  type AutomationRunOutputSnapshot
} from '../../../shared/automations/history/automation-run'
import {
  activeAutomationAgentStep,
  activeAutomationStepIndex,
  automationRunStepOperationIdentity,
  capAutomationStepOutput,
  replaceAutomationStepRecord,
  type AutomationRunWorkflow
} from '../../../shared/automations/workflow/automation-run-workflow'
import { MAX_AUTOMATION_STEP_CORRECTIONS } from '../../../shared/automations/workflow/automation-workflow-steps'
import { checkAutomationReturns } from '../../../shared/automations/workflow/automation-step-returns'
import type { AutomationWorkflowEngineDeps } from './automation-workflow-engine-deps'
import { dispatchAutomationWorkflowStep } from './automation-workflow-step-dispatch'
import { AutomationWorkflowApprovalTimeouts } from './automation-workflow-approval-timeouts'
import {
  approveAutomationWorkflowRun,
  cancelAutomationRun,
  expireAutomationWorkflowApproval,
  resumeAutomationWorkflowRun,
  type AutomationWorkflowControlContext
} from './automation-workflow-run-control'

/**
 * Drives multi-step runs on top of the single-prompt pipeline: the first prompt launches like
 * any run, and each completion this engine intercepts records the step and starts the next.
 * Every transition is one durable write, so a restart resumes at the first unfinished step and
 * replays only operation ids whose receipts are missing.
 */
export class AutomationWorkflowEngine {
  private readonly deps: AutomationWorkflowEngineDeps
  private readonly timeouts: AutomationWorkflowApprovalTimeouts
  private readonly control: AutomationWorkflowControlContext
  private disposed = false

  constructor(deps: AutomationWorkflowEngineDeps) {
    this.deps = deps
    const now = (): number => deps.now?.() ?? Date.now()
    this.timeouts = new AutomationWorkflowApprovalTimeouts((run) => {
      void deps
        .inLane(run.automationId, () => expireAutomationWorkflowApproval(this.control, run.id))
        .catch((error: unknown) =>
          console.error('[automations] could not stop an expired approval:', error)
        )
    }, now)
    this.control = {
      deps,
      now,
      timeouts: this.timeouts,
      ownsRun: (run) => this.ownsRun(run),
      advance: (run, workflow, next, snapshot) => this.advance(run, workflow, next, snapshot),
      launchInLane: (run) => this.launchInLane(run)
    }
  }

  /** Runs the completion watcher must leave alone: paused, at an approval, or launching a later step. */
  ownsRun(run: AutomationRun): boolean {
    const workflow = run.workflow
    if (!workflow || isFinalAutomationRunStatus(run.status)) {
      return false
    }
    if (run.status === 'paused') {
      return true
    }
    const index = activeAutomationStepIndex(workflow)
    if (index < 0) {
      return false
    }
    if (workflow.steps[index]?.kind === 'approval') {
      return true
    }
    return run.status === 'dispatching' && automationRunStepOperationIdentity(run).id !== run.id
  }

  /** Picks up owned runs after a restart. */
  start(runs: readonly AutomationRun[]): void {
    this.disposed = false
    this.timeouts.restart()
    for (const run of runs) {
      if (!this.ownsRun(run) || run.status === 'paused') {
        continue
      }
      if (run.status === 'dispatching') {
        this.launchInLane(run)
      } else {
        this.timeouts.schedule(run)
      }
    }
  }

  dispose(): void {
    this.disposed = true
    this.timeouts.dispose()
  }

  resume(runId: string): Promise<AutomationRun> {
    return resumeAutomationWorkflowRun(this.control, runId)
  }

  cancel(runId: string): Promise<AutomationRun> {
    return cancelAutomationRun(this.control, runId)
  }

  approve(runId: string, choice: string): Promise<AutomationRun> {
    return approveAutomationWorkflowRun(this.control, runId, choice)
  }

  /** Returns the run when the result advanced or paused a workflow; null to write it as usual. */
  async intercept(result: AutomationDispatchResult): Promise<AutomationRun | null> {
    if (result.status !== 'completed' && result.status !== 'dispatch_failed') {
      return null
    }
    const run = this.deps.findRun(result.runId)
    if (!run?.workflow || isFinalAutomationRunStatus(run.status) || run.status === 'paused') {
      return null
    }
    const active = activeAutomationAgentStep(run.workflow)
    if (!active) {
      return null
    }
    const { index, record } = active
    const firstPrompt = index === 0 && record.attempt === 0 && record.corrections === 0
    if (record.status !== 'running' && !(firstPrompt && record.status === 'pending')) {
      return null
    }
    if (result.status === 'dispatch_failed') {
      // A first prompt that never reached its agent is an ordinary launch failure.
      if (firstPrompt && run.dispatchedAt === null) {
        return null
      }
      return await this.pause(run, run.workflow, index, result.error ?? 'The step did not finish.')
    }
    return await this.completeAgentStep(run, run.workflow, active, result)
  }

  private async completeAgentStep(
    run: AutomationRun,
    workflow: AutomationRunWorkflow,
    { index, step, record }: NonNullable<ReturnType<typeof activeAutomationAgentStep>>,
    result: AutomationDispatchResult
  ): Promise<AutomationRun> {
    const output = result.outputSnapshot?.content ?? ''
    const chatSessionId = result.chatSessionId ?? run.chatSessionId
    const startedAt = record.startedAt ?? run.dispatchedAt ?? run.startedAt
    let structured: unknown
    if (step.returns) {
      const checked = checkAutomationReturns(output, step.returns)
      if (!checked.ok) {
        const problem = checked.errors.join('; ')
        if (record.corrections >= MAX_AUTOMATION_STEP_CORRECTIONS) {
          return await this.pause(
            run,
            workflow,
            index,
            `The reply did not match this step's result format after ${MAX_AUTOMATION_STEP_CORRECTIONS} corrections: ${problem}`,
            { chatSessionId, ...capAutomationStepOutput(output) }
          )
        }
        const updated = await this.deps.writeRun({
          runId: run.id,
          status: 'dispatching',
          chatSessionId,
          outputSnapshot: result.outputSnapshot ?? null,
          workflow: replaceAutomationStepRecord(workflow, index, {
            status: 'running',
            startedAt,
            corrections: record.corrections + 1,
            chatSessionId,
            error: problem,
            ...capAutomationStepOutput(output)
          })
        })
        this.launchInLane(updated)
        return updated
      }
      structured = checked.value
    }
    const completed = replaceAutomationStepRecord(workflow, index, {
      status: 'completed',
      startedAt,
      completedAt: this.control.now(),
      chatSessionId,
      error: null,
      ...capAutomationStepOutput(output),
      ...(structured !== undefined ? { structured } : {})
    })
    return await this.advance(
      { ...run, chatSessionId },
      completed,
      index + 1,
      result.outputSnapshot ?? null
    )
  }

  private async advance(
    run: AutomationRun,
    workflow: AutomationRunWorkflow,
    next: number,
    snapshot: AutomationRunOutputSnapshot | null
  ): Promise<AutomationRun> {
    const step = workflow.steps[next]
    if (!step) {
      return await this.deps.settleRun({
        runId: run.id,
        status: 'completed',
        sessionKind: 'chat',
        chatSessionId: run.chatSessionId,
        workspaceId: run.workspaceId,
        outputSnapshot: snapshot,
        workflow
      })
    }
    const now = this.control.now()
    if (step.kind === 'approval') {
      const updated = await this.deps.writeRun({
        runId: run.id,
        status: 'waiting_for_input',
        waitingForInput: { kind: 'workflow_approval', since: now, detail: step.title },
        outputSnapshot: snapshot,
        workflow: replaceAutomationStepRecord(workflow, next, {
          status: 'waiting',
          startedAt: now,
          deadlineAt: step.timeoutMinutes ? now + step.timeoutMinutes * 60_000 : null,
          error: null
        })
      })
      this.timeouts.schedule(updated)
      this.deps.notifyWaiting(updated)
      return updated
    }
    const updated = await this.deps.writeRun({
      runId: run.id,
      status: 'dispatching',
      outputSnapshot: snapshot,
      workflow: replaceAutomationStepRecord(workflow, next, {
        status: 'running',
        startedAt: now,
        corrections: 0,
        error: null
      })
    })
    this.launchInLane(updated)
    return updated
  }

  private launchInLane(run: AutomationRun): void {
    void this.deps
      .inLane(run.automationId, () =>
        dispatchAutomationWorkflowStep(
          {
            deps: this.deps,
            disposed: () => this.disposed,
            pause: (current, workflow, index, error) => this.pause(current, workflow, index, error)
          },
          run.id
        )
      )
      .catch((error: unknown) => console.error('[automations] workflow step launch failed:', error))
  }

  private async pause(
    run: AutomationRun,
    workflow: AutomationRunWorkflow,
    index: number,
    error: string,
    patch: Parameters<typeof replaceAutomationStepRecord>[2] = {}
  ): Promise<AutomationRun> {
    return await this.deps.writeRun({
      runId: run.id,
      status: 'paused',
      error,
      workflow: replaceAutomationStepRecord(workflow, index, {
        ...patch,
        status: 'failed',
        completedAt: this.control.now(),
        error
      })
    })
  }
}
