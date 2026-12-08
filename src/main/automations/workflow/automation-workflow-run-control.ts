import {
  isFinalAutomationRunStatus,
  type AutomationRun,
  type AutomationRunOutputSnapshot
} from '../../../shared/automations/history/automation-run'
import {
  activeAutomationAgentStep,
  activeAutomationStepIndex,
  replaceAutomationStepRecord,
  type AutomationRunWorkflow
} from '../../../shared/automations/workflow/automation-run-workflow'
import {
  approvalStepChoices,
  approvalStepStopChoices,
  matchApprovalChoice
} from '../../../shared/automations/workflow/automation-workflow-steps'
import type { AutomationWorkflowApprovalTimeouts } from './automation-workflow-approval-timeouts'
import type { AutomationWorkflowEngineDeps } from './automation-workflow-engine-deps'

export type AutomationWorkflowControlContext = {
  deps: AutomationWorkflowEngineDeps
  now: () => number
  timeouts: AutomationWorkflowApprovalTimeouts
  ownsRun: (run: AutomationRun) => boolean
  advance: (
    run: AutomationRun,
    workflow: AutomationRunWorkflow,
    next: number,
    snapshot: AutomationRunOutputSnapshot | null
  ) => Promise<AutomationRun>
  launchInLane: (run: AutomationRun) => void
}

function requireRun(ctx: AutomationWorkflowControlContext, runId: string): AutomationRun {
  const run = ctx.deps.findRun(runId)
  if (!run) {
    throw new Error('Automation run not found.')
  }
  return run
}

/** Serialized with the automation's dispatch lane, re-reading the run inside it. */
function inRunLane(
  ctx: AutomationWorkflowControlContext,
  runId: string,
  operation: (run: AutomationRun) => Promise<AutomationRun>
): Promise<AutomationRun> {
  const { automationId } = requireRun(ctx, runId)
  return ctx.deps.inLane(automationId, () => operation(requireRun(ctx, runId)))
}

/** Retries the failed step with a fresh operation id; completed steps are never sent again. */
export function resumeAutomationWorkflowRun(
  ctx: AutomationWorkflowControlContext,
  runId: string
): Promise<AutomationRun> {
  return inRunLane(ctx, runId, async (run) => {
    const active = run.workflow ? activeAutomationAgentStep(run.workflow) : null
    if (run.status !== 'paused' || !run.workflow || !active) {
      throw new Error('Only a paused workflow run can be resumed.')
    }
    if (!run.workspaceId) {
      throw new Error('This run never reached its workspace. Run the automation again instead.')
    }
    const updated = await ctx.deps.writeRun({
      runId,
      status: 'dispatching',
      workflow: replaceAutomationStepRecord(run.workflow, active.index, {
        status: 'running',
        attempt: active.record.attempt + 1,
        corrections: 0,
        startedAt: ctx.now(),
        completedAt: null,
        error: null
      })
    })
    ctx.launchInLane(updated)
    return updated
  })
}

/** Stops any started run; an agent turn already in flight finishes in its chat but no later step starts. */
export function cancelAutomationRun(
  ctx: AutomationWorkflowControlContext,
  runId: string
): Promise<AutomationRun> {
  return inRunLane(ctx, runId, async (run) => {
    if (isFinalAutomationRunStatus(run.status)) {
      throw new Error('This run already finished.')
    }
    if (run.status === 'pending' || (run.status === 'dispatching' && !ctx.ownsRun(run))) {
      throw new Error('This run is still starting. Cancel it once its agent has started.')
    }
    ctx.timeouts.clear(runId)
    const index = run.workflow ? activeAutomationStepIndex(run.workflow) : -1
    return await ctx.deps.settleRun({
      runId,
      status: 'cancelled',
      error: 'Cancelled.',
      ...(run.workflow && index >= 0
        ? {
            workflow: replaceAutomationStepRecord(run.workflow, index, {
              status: 'cancelled',
              completedAt: ctx.now()
            })
          }
        : {})
    })
  })
}

export function approveAutomationWorkflowRun(
  ctx: AutomationWorkflowControlContext,
  runId: string,
  answer: string
): Promise<AutomationRun> {
  return inRunLane(ctx, runId, async (run) => {
    const workflow = run.workflow
    const index = workflow ? activeAutomationStepIndex(workflow) : -1
    const step = workflow?.steps[index]
    if (
      !workflow ||
      run.status !== 'waiting_for_input' ||
      step?.kind !== 'approval' ||
      workflow.records[index]?.status !== 'waiting'
    ) {
      throw new Error('This run is not waiting for an approval.')
    }
    const choice = matchApprovalChoice(step, answer)
    if (!choice) {
      throw new Error(`Choose one of: ${approvalStepChoices(step).join(', ')}.`)
    }
    ctx.timeouts.clear(runId)
    const answered = replaceAutomationStepRecord(workflow, index, {
      status: 'completed',
      completedAt: ctx.now(),
      choice,
      output: choice,
      error: null
    })
    const stops = approvalStepStopChoices(step).some(
      (entry) => entry.toLowerCase() === choice.toLowerCase()
    )
    if (stops) {
      return await ctx.deps.settleRun({
        runId,
        status: 'cancelled',
        error: `Stopped at "${step.title}": ${choice}.`,
        workflow: answered
      })
    }
    return await ctx.advance(run, answered, index + 1, run.outputSnapshot)
  })
}

export async function expireAutomationWorkflowApproval(
  ctx: AutomationWorkflowControlContext,
  runId: string
): Promise<void> {
  const run = ctx.deps.findRun(runId)
  const index = run?.workflow ? activeAutomationStepIndex(run.workflow) : -1
  const step = run?.workflow?.steps[index]
  const record = run?.workflow?.records[index]
  if (
    !run?.workflow ||
    run.status !== 'waiting_for_input' ||
    step?.kind !== 'approval' ||
    record?.status !== 'waiting' ||
    !record.deadlineAt
  ) {
    return
  }
  if (record.deadlineAt > ctx.now()) {
    ctx.timeouts.schedule(run)
    return
  }
  const error = `No one answered "${step.title}" in time, so the workflow stopped.`
  await ctx.deps.settleRun({
    runId,
    status: 'cancelled',
    error,
    workflow: replaceAutomationStepRecord(run.workflow, index, {
      status: 'cancelled',
      completedAt: ctx.now(),
      error
    })
  })
}
