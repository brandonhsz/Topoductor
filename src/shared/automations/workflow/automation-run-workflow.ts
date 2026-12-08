import type { AutomationAgentStep, AutomationStep } from './automation-workflow-steps'
import type {
  AutomationStepTemplateContext,
  AutomationStepTemplateValue
} from './automation-step-template'

export type AutomationRunStepStatus =
  | 'pending'
  | 'running'
  /** An approval step waiting for the user's choice. */
  | 'waiting'
  | 'completed'
  | 'failed'
  | 'cancelled'

export type AutomationRunStepRecord = {
  id: string
  status: AutomationRunStepStatus
  /** Bumped by each resume, so a resumed step gets a fresh operation id while a restart reuses the old one. */
  attempt: number
  /** Structured-output correction prompts sent for the current attempt. */
  corrections: number
  startedAt: number | null
  completedAt: number | null
  chatSessionId: string | null
  output: string | null
  outputTruncated?: boolean
  /** The validated `returns` value. */
  structured?: unknown
  /** The answer to an approval step. */
  choice?: string | null
  /** Failure reason, or the validation problem a pending correction asks the agent to fix. */
  error: string | null
  /** When an unanswered approval stops the run. */
  deadlineAt?: number | null
}

/** Step journal stored on the run; `steps` snapshots the definition so later edits never alter a run in flight. */
export type AutomationRunWorkflow = {
  steps: readonly AutomationStep[]
  records: readonly AutomationRunStepRecord[]
}

/** Per-step output kept on the run; the final output keeps the larger run snapshot cap. */
export const MAX_AUTOMATION_STEP_OUTPUT_CHARS = 64 * 1024

export function createAutomationRunWorkflow(
  steps: readonly AutomationStep[]
): AutomationRunWorkflow {
  return {
    steps: structuredClone([...steps]),
    records: steps.map((step) => ({
      id: step.id,
      status: 'pending',
      attempt: 0,
      corrections: 0,
      startedAt: null,
      completedAt: null,
      chatSessionId: null,
      output: null,
      error: null
    }))
  }
}

/** First step that has not completed; -1 once every step completed. */
export function activeAutomationStepIndex(workflow: AutomationRunWorkflow): number {
  return workflow.records.findIndex((record) => record.status !== 'completed')
}

export function replaceAutomationStepRecord(
  workflow: AutomationRunWorkflow,
  index: number,
  patch: Partial<AutomationRunStepRecord>
): AutomationRunWorkflow {
  return {
    steps: workflow.steps,
    records: workflow.records.map((record, at) => (at === index ? { ...record, ...patch } : record))
  }
}

export function capAutomationStepOutput(output: string): {
  output: string
  outputTruncated?: true
} {
  return output.length > MAX_AUTOMATION_STEP_OUTPUT_CHARS
    ? { output: output.slice(-MAX_AUTOMATION_STEP_OUTPUT_CHARS), outputTruncated: true }
    : { output }
}

/**
 * The identity whose operation ids carry the active step's prompt. The first prompt of the first
 * step keeps the run's own identity, so it shares receipts with ordinary single-prompt runs.
 */
export function automationRunStepOperationIdentity(run: {
  id: string
  createdAt: number
  workflow?: AutomationRunWorkflow | null
}): { id: string; createdAt: number } {
  const workflow = run.workflow
  const index = workflow ? activeAutomationStepIndex(workflow) : -1
  const record = index >= 0 ? workflow?.records[index] : undefined
  if (!record || (index === 0 && record.attempt === 0 && record.corrections === 0)) {
    return { id: run.id, createdAt: run.createdAt }
  }
  return {
    id: `${run.id}:${record.id}:${record.attempt}:${record.corrections}`,
    createdAt: run.createdAt
  }
}

export function automationStepTemplateContext(
  workflow: AutomationRunWorkflow,
  index: number
): AutomationStepTemplateContext {
  const steps: Record<string, AutomationStepTemplateValue> = {}
  let previous: AutomationStepTemplateContext['previous'] = null
  for (const record of workflow.records.slice(0, index)) {
    if (record.status !== 'completed') {
      continue
    }
    const value = {
      output: record.output ?? record.choice ?? '',
      ...(record.structured !== undefined ? { structured: record.structured } : {})
    }
    steps[record.id] = value
    previous = value
  }
  return { previous, steps }
}

/** The chat a continueSession step (or a correction) sends into: the nearest earlier agent step's. */
export function previousAgentStepSession(
  workflow: AutomationRunWorkflow,
  index: number
): string | null {
  for (let at = index - 1; at >= 0; at -= 1) {
    if (workflow.steps[at]?.kind === 'agent') {
      return workflow.records[at]?.chatSessionId ?? null
    }
  }
  return null
}

export function activeAutomationAgentStep(
  workflow: AutomationRunWorkflow
): { index: number; step: AutomationAgentStep; record: AutomationRunStepRecord } | null {
  const index = activeAutomationStepIndex(workflow)
  const step = index >= 0 ? workflow.steps[index] : undefined
  const record = index >= 0 ? workflow.records[index] : undefined
  return step?.kind === 'agent' && record ? { index, step, record } : null
}
