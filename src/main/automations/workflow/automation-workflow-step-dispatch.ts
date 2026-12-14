import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import {
  activeAutomationAgentStep,
  automationRunStepOperationIdentity,
  replaceAutomationStepRecord,
  type AutomationRunWorkflow
} from '../../../shared/automations/workflow/automation-run-workflow'
import { automationStepLaunchPrompt } from '../../../shared/automations/workflow/automation-step-prompt'
import type { AutomationWorkflowEngineDeps } from './automation-workflow-engine-deps'

export type AutomationWorkflowStepDispatchContext = {
  deps: AutomationWorkflowEngineDeps
  disposed: () => boolean
  pause: (
    run: AutomationRun,
    workflow: AutomationRunWorkflow,
    index: number,
    error: string
  ) => Promise<AutomationRun>
}

/** The run still waits for this identity's launch (not cancelled or superseded meanwhile). */
function launching(
  deps: AutomationWorkflowEngineDeps,
  runId: string,
  identityId: string
): AutomationRun | null {
  const run = deps.findRun(runId)
  return run?.workflow &&
    run.status === 'dispatching' &&
    automationRunStepOperationIdentity(run).id === identityId
    ? run
    : null
}

/** Launches the active step of a run the engine moved to `dispatching`; failures pause the run. */
export async function dispatchAutomationWorkflowStep(
  ctx: AutomationWorkflowStepDispatchContext,
  runId: string
): Promise<void> {
  const { deps } = ctx
  const run = deps.findRun(runId)
  if (ctx.disposed() || !run?.workflow || run.status !== 'dispatching') {
    return
  }
  const active = activeAutomationAgentStep(run.workflow)
  const identity = automationRunStepOperationIdentity(run)
  // The ordinary dispatch pipeline owns the run's first prompt.
  if (!active || identity.id === run.id) {
    return
  }
  const automation = deps.readAutomation(run.automationId)
  const launchStep = deps.launchStep
  const problem = !automation
    ? 'The automation was removed, so this workflow cannot continue.'
    : !run.workspaceId
      ? 'This run has no workspace to continue in.'
      : !launchStep
        ? 'This host cannot start workflow steps right now.'
        : null
  if (problem || !automation || !launchStep) {
    await ctx.pause(run, run.workflow, active.index, problem ?? 'The workflow cannot continue.')
    return
  }
  try {
    const launched = await launchStep({
      automation,
      run,
      step: active.step,
      identity,
      ...automationStepLaunchPrompt(run.workflow, active.index, run.chatSessionId)
    })
    const current = launching(deps, runId, identity.id)
    if (!current?.workflow) {
      return
    }
    await deps.settleRun({
      runId,
      status: 'dispatched',
      sessionKind: 'chat',
      chatSessionId: launched.chatSessionId,
      workspaceId: launched.workspaceId,
      workflow: replaceAutomationStepRecord(current.workflow, active.index, {
        chatSessionId: launched.chatSessionId
      })
    })
  } catch (error) {
    const current = launching(deps, runId, identity.id)
    if (current?.workflow) {
      const message = error instanceof Error ? error.message : String(error)
      await ctx.pause(current, current.workflow, active.index, message)
    }
  }
}
