import { translate } from '@/i18n/i18n'
import type { AutomationDraft } from './authoring/AutomationEditorDialog'
import type { Automation } from '../../../../shared/automations/automation-definition'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import {
  MAX_AUTOMATION_STEPS,
  parseAutomationSteps,
  type AutomationStep
} from '../../../../shared/automations/workflow/automation-workflow-steps'

function nextStepId(steps: readonly AutomationStep[]): string {
  const used = new Set(steps.map((step) => step.id))
  let n = steps.length + 1
  while (used.has(`step-${n}`)) {
    n += 1
  }
  return `step-${n}`
}

/** Appends a step; the first follow-up also turns the main prompt into step 1. */
export function addAutomationDraftStep(
  steps: readonly AutomationStep[] | undefined,
  kind: AutomationStep['kind'],
  prompt: string
): AutomationStep[] {
  const base: AutomationStep[] = steps?.length
    ? [...steps]
    : [{ id: 'step-1', kind: 'agent', prompt }]
  if (base.length >= MAX_AUTOMATION_STEPS) {
    return base
  }
  const id = nextStepId(base)
  return [
    ...base,
    kind === 'agent'
      ? { id, kind, prompt: '{{previous.output}}' }
      : { id, kind, title: translate('automations.workflow.defaultApprovalTitle', 'Continue?') }
  ]
}

/** Step 1 is the main prompt, so only follow-ups move; one left means a plain automation again. */
export function moveAutomationDraftStep(
  steps: readonly AutomationStep[],
  index: number,
  offset: -1 | 1
): AutomationStep[] {
  const target = index + offset
  if (index < 1 || target < 1 || target >= steps.length) {
    return [...steps]
  }
  const next = [...steps]
  const [moved] = next.splice(index, 1)
  next.splice(target, 0, moved!)
  return next
}

export function removeAutomationDraftStep(
  steps: readonly AutomationStep[],
  index: number
): AutomationStep[] {
  if (index < 1) {
    return [...steps]
  }
  const next = steps.filter((_, at) => at !== index)
  return next.length > 1 ? next : []
}

export function replaceAutomationDraftStep(
  steps: readonly AutomationStep[],
  index: number,
  step: AutomationStep
): AutomationStep[] {
  return steps.map((current, at) => (at === index ? step : current))
}

/** Validated steps to save (throws user-facing errors); step 1 always carries the main prompt. */
export function automationDraftStepsForSave(
  steps: readonly AutomationStep[] | undefined,
  prompt: string,
  agentId: Automation['agentId']
): AutomationStep[] {
  if (!steps || steps.length < 2) {
    return []
  }
  return parseAutomationSteps(
    steps.map((step, index) => (index === 0 && step.kind === 'agent' ? { ...step, prompt } : step)),
    isTuiAgent(agentId) ? agentId : null
  )
}

/** The `steps` update for a save; editing step 1's prompt rewrites the saved steps too. */
export function automationDraftStepsUpdate(
  draft: Pick<AutomationDraft, 'steps' | 'prompt' | 'agentId'>,
  edited: (key: 'steps' | 'prompt') => boolean
): { steps?: AutomationStep[] } {
  return edited('steps') || (edited('prompt') && draft.steps?.length)
    ? { steps: automationDraftStepsForSave(draft.steps, draft.prompt, draft.agentId) }
    : {}
}

/** Comma-separated choice text; empty means the defaults. */
export function parseAutomationChoiceList(text: string): string[] | undefined {
  const choices = text
    .split(',')
    .map((choice) => choice.trim())
    .filter(Boolean)
  return choices.length ? choices : undefined
}
