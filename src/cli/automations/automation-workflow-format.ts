import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { activeAutomationStepIndex } from '../../shared/automations/workflow/automation-run-workflow'
import {
  approvalStepChoices,
  automationStepLabel,
  type AutomationStep
} from '../../shared/automations/workflow/automation-workflow-steps'

const STEP_OUTPUT_PREVIEW_CHARS = 120

function preview(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > STEP_OUTPUT_PREVIEW_CHARS
    ? `${line.slice(0, STEP_OUTPUT_PREVIEW_CHARS)}…`
    : line
}

/** One line per defined step, for `automations show`. */
export function formatAutomationSteps(steps: readonly AutomationStep[] | undefined): string[] {
  if (!steps?.length) {
    return []
  }
  return [
    'steps:',
    ...steps.map((step, index) =>
      step.kind === 'agent'
        ? `  ${index + 1}. ${step.id} (agent${step.agentId ? `, ${step.agentId}` : ''}${step.model ? ` ${step.model}` : ''}${step.continueSession ? ', same session' : ''}${step.returns ? ', returns JSON' : ''}): ${preview(step.prompt)}`
        : `  ${index + 1}. ${step.id} (approval: ${approvalStepChoices(step).join(' / ')}${step.timeoutMinutes ? `, ${step.timeoutMinutes}m timeout` : ''}): ${step.title}`
    )
  ]
}

/** Per-step progress of a workflow run, for `automations runs`. */
export function formatAutomationRunSteps(run: AutomationRun): string {
  const workflow = run.workflow
  if (!workflow) {
    return ''
  }
  const lines = workflow.steps.map((step, index) => {
    const record = workflow.records[index]
    const status = record?.status ?? 'pending'
    const detail =
      record?.choice ?? (record?.error && status !== 'completed' ? record.error : record?.output)
    const retry = record?.attempt ? ` (attempt ${record.attempt + 1})` : ''
    return `  ${index + 1}. ${automationStepLabel(step, index)} [${step.kind}] ${status}${retry}${detail ? `: ${preview(detail)}` : ''}`
  })
  return `\nsteps:\n${lines.join('\n')}${formatAutomationRunNextAction(run)}`
}

function formatAutomationRunNextAction(run: AutomationRun): string {
  if (run.status === 'paused') {
    return `\nnext: topo automations resume ${run.id}  (or: topo automations cancel ${run.id})`
  }
  const index = run.workflow ? activeAutomationStepIndex(run.workflow) : -1
  const step = run.workflow?.steps[index]
  if (run.status === 'waiting_for_input' && step?.kind === 'approval') {
    return `\nnext: topo automations approve ${run.id} --choice <${approvalStepChoices(step).join('|')}>`
  }
  return ''
}

const INPUT_REQUEST_LABELS: Record<string, string> = {
  question: 'a question',
  approval: 'an approval',
  hooks_review: 'a hooks review',
  workflow_approval: 'a workflow approval'
}

/** What a waiting run is blocked on, for `automations runs`. */
export function formatAutomationRunWait(run: AutomationRun): string {
  const wait = run.status === 'waiting_for_input' ? run.waitingForInput : null
  if (!wait) {
    return ''
  }
  const what = INPUT_REQUEST_LABELS[wait.kind] ?? 'input'
  const detail = wait.detail ? `: ${wait.detail}` : ''
  const answer =
    wait.kind === 'workflow_approval'
      ? 'answer with topo automations approve or in Topo'
      : 'open the session in Topo to answer'
  return `\nwaiting: ${what} since ${new Date(wait.since).toISOString()}${detail} (${answer})`
}

/** The wait and step lines of `automations run` / `show` output for one run. */
export function formatAutomationRunWorkflowLines(run: AutomationRun): string[] {
  return [formatAutomationRunWait(run), formatAutomationRunSteps(run)]
    .filter(Boolean)
    .map((text) => text.trim())
}

/** Acknowledgements for the statuses wait-for-input and workflows add. */
export function workflowRunAcknowledgement(run: { id: string; status: string }): string | null {
  switch (run.status) {
    case 'waiting_for_input':
      return `Run ${run.id} is waiting for your input (waiting_for_input).`
    case 'paused':
      return `Run ${run.id} is paused at a failed step (paused).`
    case 'cancelled':
      return `Cancelled run ${run.id}.`
    default:
      return null
  }
}
