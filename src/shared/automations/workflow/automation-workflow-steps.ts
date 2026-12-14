import type { TuiAgent } from '../../agent-launch/catalog/tui-agent'
import { isTuiAgent } from '../../agent-launch/catalog/tui-agent-config'
import {
  automationReturnsSchemaProblem,
  type AutomationReturnsSchema
} from './automation-step-returns'
import { automationStepTemplateReferences } from './automation-step-template'

export type AutomationAgentStep = {
  id: string
  kind: 'agent'
  title?: string
  /** May reference `{{previous.output}}` and `{{steps.<id>.output}}` of earlier steps. */
  prompt: string
  /** Defaults to the automation's agent. */
  agentId?: TuiAgent
  model?: string
  /** Send this step into the previous agent step's chat instead of a fresh one. */
  continueSession?: boolean
  /** Structured output the reply must end with; invalid replies get up to two correction prompts. */
  returns?: AutomationReturnsSchema
}

export type AutomationApprovalStep = {
  id: string
  kind: 'approval'
  title: string
  detail?: string
  /** Defaults to Approve / Reject. */
  choices?: readonly string[]
  /** Choices that stop the run; defaults to Reject when choices are defaulted. */
  stopChoices?: readonly string[]
  /** Unanswered approvals stop the run after this long; absent waits indefinitely. */
  timeoutMinutes?: number
}

export type AutomationStep = AutomationAgentStep | AutomationApprovalStep

export const MAX_AUTOMATION_STEPS = 20
export const MAX_AUTOMATION_STEP_CORRECTIONS = 2
const MAX_APPROVAL_CHOICES = 6
const STEP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/
const DEFAULT_APPROVAL_CHOICES = ['Approve', 'Reject']

export function approvalStepChoices(step: AutomationApprovalStep): readonly string[] {
  return step.choices?.length ? step.choices : DEFAULT_APPROVAL_CHOICES
}

export function approvalStepStopChoices(step: AutomationApprovalStep): readonly string[] {
  return step.stopChoices ?? (step.choices?.length ? [] : ['Reject'])
}

/** Case-insensitive match so CLI and phone answers need not repeat the exact casing. */
export function matchApprovalChoice(step: AutomationApprovalStep, answer: string): string | null {
  const wanted = answer.trim().toLowerCase()
  return approvalStepChoices(step).find((choice) => choice.toLowerCase() === wanted) ?? null
}

export function isAutomationWorkflow(steps: readonly AutomationStep[] | undefined): boolean {
  return Boolean(steps && steps.length > 0)
}

export function automationStepLabel(step: AutomationStep, index: number): string {
  const title = step.title?.trim()
  return title || `Step ${index + 1}`
}

/** Effective agent of each step, so continueSession can refuse a change of agent. */
function stepAgent(step: AutomationAgentStep, defaultAgent: TuiAgent | null): TuiAgent | null {
  return step.agentId ?? defaultAgent
}

function optionalString(value: unknown, field: string, where: string): string | undefined {
  if (value === undefined) {
    return undefined
  }
  if (typeof value !== 'string') {
    throw new Error(`${where}: ${field} must be text.`)
  }
  return value.trim() ? value : undefined
}

function parseAgentStep(raw: Record<string, unknown>, id: string, where: string): AutomationStep {
  if (typeof raw.prompt !== 'string' || !raw.prompt.trim()) {
    throw new Error(`${where}: an agent step needs a prompt.`)
  }
  if (raw.agentId !== undefined && !isTuiAgent(raw.agentId)) {
    throw new Error(`${where}: unknown agent ${String(raw.agentId)}.`)
  }
  if (raw.continueSession !== undefined && typeof raw.continueSession !== 'boolean') {
    throw new Error(`${where}: continueSession must be true or false.`)
  }
  let returns: AutomationReturnsSchema | undefined
  if (raw.returns !== undefined) {
    const problem = automationReturnsSchemaProblem(raw.returns)
    if (problem) {
      throw new Error(`${where}: returns ${problem}`)
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: automationReturnsSchemaProblem accepted the shape.
    returns = raw.returns as AutomationReturnsSchema
  }
  const title = optionalString(raw.title, 'title', where)
  const model = optionalString(raw.model, 'model', where)
  return {
    id,
    kind: 'agent',
    ...(title ? { title: title.trim() } : {}),
    prompt: raw.prompt,
    ...(isTuiAgent(raw.agentId) ? { agentId: raw.agentId } : {}),
    ...(model ? { model: model.trim() } : {}),
    ...(raw.continueSession === true ? { continueSession: true } : {}),
    ...(returns ? { returns } : {})
  }
}

function parseChoiceList(value: unknown, field: string, where: string): string[] | undefined {
  if (value === undefined) {
    return undefined
  }
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || !entry.trim())) {
    throw new Error(`${where}: ${field} must be a list of non-empty names.`)
  }
  const list = value.map((entry: string) => entry.trim())
  if (new Set(list.map((entry) => entry.toLowerCase())).size !== list.length) {
    throw new Error(`${where}: ${field} has duplicates.`)
  }
  return list
}

function parseApprovalStep(
  raw: Record<string, unknown>,
  id: string,
  where: string
): AutomationStep {
  if (typeof raw.title !== 'string' || !raw.title.trim()) {
    throw new Error(`${where}: an approval step needs a title.`)
  }
  const choices = parseChoiceList(raw.choices, 'choices', where)
  if (choices && (choices.length === 0 || choices.length > MAX_APPROVAL_CHOICES)) {
    throw new Error(`${where}: an approval step takes 1 to ${MAX_APPROVAL_CHOICES} choices.`)
  }
  const stopChoices = parseChoiceList(raw.stopChoices, 'stopChoices', where)
  const known = new Set((choices ?? DEFAULT_APPROVAL_CHOICES).map((entry) => entry.toLowerCase()))
  if (stopChoices?.some((entry) => !known.has(entry.toLowerCase()))) {
    throw new Error(`${where}: stopChoices must be among the step's choices.`)
  }
  if (
    raw.timeoutMinutes !== undefined &&
    (typeof raw.timeoutMinutes !== 'number' ||
      !Number.isSafeInteger(raw.timeoutMinutes) ||
      raw.timeoutMinutes < 1)
  ) {
    throw new Error(`${where}: timeoutMinutes must be a positive whole number.`)
  }
  const detail = optionalString(raw.detail, 'detail', where)
  return {
    id,
    kind: 'approval',
    title: raw.title.trim(),
    ...(detail ? { detail: detail.trim() } : {}),
    ...(choices ? { choices } : {}),
    ...(stopChoices ? { stopChoices } : {}),
    ...(typeof raw.timeoutMinutes === 'number' ? { timeoutMinutes: raw.timeoutMinutes } : {})
  }
}

/**
 * Validates untrusted step definitions (RPC, CLI files, editors) and returns normalized steps;
 * throws a user-facing message. A null agent defers the continueSession agent check to the store.
 */
export function parseAutomationSteps(
  raw: unknown,
  defaultAgent: TuiAgent | null
): AutomationStep[] {
  if (!Array.isArray(raw)) {
    throw new Error('Workflow steps must be a list.')
  }
  if (raw.length > MAX_AUTOMATION_STEPS) {
    throw new Error(`A workflow can have at most ${MAX_AUTOMATION_STEPS} steps.`)
  }
  const steps: AutomationStep[] = []
  const seen = new Set<string>()
  for (const [index, entry] of raw.entries()) {
    const where = `Step ${index + 1}`
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`${where} is not a step.`)
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: narrowed to a non-array object above.
    const record = entry as Record<string, unknown>
    const id = record.id
    if (typeof id !== 'string' || !STEP_ID_PATTERN.test(id)) {
      throw new Error(
        `${where}: id must be 1-40 letters, digits, "-" or "_", starting with a letter or digit.`
      )
    }
    if (seen.has(id)) {
      throw new Error(`${where}: id "${id}" is used twice.`)
    }
    const step =
      record.kind === 'agent'
        ? parseAgentStep(record, id, where)
        : record.kind === 'approval'
          ? parseApprovalStep(record, id, where)
          : null
    if (!step) {
      throw new Error(`${where}: kind must be "agent" or "approval".`)
    }
    if (index === 0 && step.kind !== 'agent') {
      throw new Error('The first workflow step must be an agent step.')
    }
    if (step.kind === 'agent') {
      assertStepReferences(step, index, seen, where)
      assertContinueSession(step, steps, defaultAgent, where)
    }
    seen.add(id)
    steps.push(step)
  }
  return steps
}

function assertStepReferences(
  step: AutomationAgentStep,
  index: number,
  earlier: ReadonlySet<string>,
  where: string
): void {
  const references = automationStepTemplateReferences(step.prompt)
  if (references.previous && index === 0) {
    throw new Error(`${where}: {{previous.output}} has no earlier step.`)
  }
  const unknown = references.stepIds.find((id) => !earlier.has(id))
  if (unknown) {
    throw new Error(`${where}: {{steps.${unknown}.output}} must name an earlier step.`)
  }
}

function assertContinueSession(
  step: AutomationAgentStep,
  earlier: readonly AutomationStep[],
  defaultAgent: TuiAgent | null,
  where: string
): void {
  if (!step.continueSession) {
    return
  }
  const previous = earlier.findLast((entry): entry is AutomationAgentStep => entry.kind === 'agent')
  if (!previous) {
    throw new Error(`${where}: continueSession needs an earlier agent step.`)
  }
  const [before, after] = [stepAgent(previous, defaultAgent), stepAgent(step, defaultAgent)]
  if (before && after && before !== after) {
    throw new Error(`${where}: continueSession cannot switch to a different agent.`)
  }
}
