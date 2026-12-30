import { isTuiAgent } from '#shared/agent-launch/catalog/tui-agent-config'
import type { Automation } from '../../../shared/automations/automation-definition'
import { parseAutomationSteps } from '../../../shared/automations/workflow/automation-workflow-steps'
import { createAutomationRunWorkflow } from '../../../shared/automations/workflow/automation-run-workflow'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'

/**
 * Normalizes `steps` in place; an empty list clears the workflow. Steps run in Chat, whose replies carry each step's output.
 * Step 1 and `prompt` stay one prompt: given steps set it, otherwise a prompt edit (older clients) rewrites step 1.
 */
export function applyAutomationWorkflowSteps(
  automation: Automation,
  raw: unknown,
  stepsGiven = true
): void {
  if (raw === undefined) {
    return
  }
  const parsed = parseAutomationSteps(
    raw,
    isTuiAgent(automation.agentId) ? automation.agentId : null
  )
  const first = parsed[0]
  const steps =
    first?.kind === 'agent' && !stepsGiven
      ? [{ ...first, prompt: automation.prompt }, ...parsed.slice(1)]
      : parsed
  if (steps.length === 0) {
    delete automation.steps
    return
  }
  if (automation.surface !== 'chat') {
    throw new Error('Workflow steps run in Chat. Switch this automation to the Chat surface.')
  }
  automation.steps = steps
  if (steps[0]?.kind === 'agent') {
    automation.prompt = steps[0].prompt
  }
}

/** A new run of a workflow automation starts with every step pending. */
export function automationRunWorkflowSeed(
  automation: Pick<Automation, 'steps'>
): Pick<AutomationRun, 'workflow'> {
  return automation.steps?.length ? { workflow: createAutomationRunWorkflow(automation.steps) } : {}
}
