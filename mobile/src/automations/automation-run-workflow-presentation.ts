import { approvalStepChoices } from '../../../src/shared/automations/workflow/automation-workflow-steps'
import { translate } from '../i18n/mobile-i18n'
import type { MobileAutomation, MobileAutomationRun } from './automation-reply-schema'

const STEP_OUTPUT_PREVIEW_CHARS = 600

export type MobileAutomationRunStepRow = {
  id: string
  label: string
  kind: 'agent' | 'approval'
  status: string
  statusLabel: string
  detail: string | null
  /** Present only on the approval the run is waiting on. */
  choices: string[] | null
}

function stepStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    pending: translate('automations.mobile.stepPending', 'Not started'),
    running: translate('automations.mobile.stepRunning', 'Running'),
    waiting: translate('automations.mobile.stepWaiting', 'Waiting for you'),
    completed: translate('automations.mobile.stepCompleted', 'Done'),
    failed: translate('automations.mobile.stepFailed', 'Failed'),
    cancelled: translate('automations.mobile.stepCancelled', 'Stopped')
  }
  return labels[status] ?? status
}

function choicesOf(step: {
  id: string
  title?: string | null
  choices?: string[] | null
}): string[] {
  return approvalStepChoices({
    id: step.id,
    kind: 'approval',
    title: step.title ?? '',
    ...(step.choices?.length ? { choices: step.choices } : {})
  })
}

function preview(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > STEP_OUTPUT_PREVIEW_CHARS
    ? `${trimmed.slice(0, STEP_OUTPUT_PREVIEW_CHARS)}…`
    : trimmed
}

/** Read-only step rows for a workflow run; null for single-prompt runs. */
export function automationRunStepRows(
  run: MobileAutomationRun
): MobileAutomationRunStepRow[] | null {
  const workflow = run.workflow
  if (!workflow?.steps.length) {
    return null
  }
  const active = workflow.records.findIndex((record) => record.status !== 'completed')
  return workflow.steps.map((step, index) => {
    const record = workflow.records[index]
    const status = record?.status ?? 'pending'
    const kind = step.kind === 'approval' ? 'approval' : 'agent'
    const waiting = kind === 'approval' && index === active && run.status === 'waiting_for_input'
    const output =
      record?.structured !== undefined ? JSON.stringify(record.structured, null, 2) : record?.output
    const detail = record?.choice
      ? translate('automations.mobile.stepAnswered', 'Answered: {{choice}}', {
          choice: record.choice
        })
      : record?.error && status !== 'completed'
        ? record.error
        : output
          ? preview(output)
          : waiting
            ? (step.detail ?? null)
            : null
    return {
      id: step.id,
      label:
        step.title?.trim() ||
        translate('automations.mobile.stepNumber', 'Step {{n}}', { n: index + 1 }),
      kind,
      status,
      statusLabel: stepStatusLabel(status),
      detail,
      choices: waiting ? choicesOf(step) : null
    }
  })
}

/** Run controls a phone offers; the host still checks each request. */
export function automationRunWorkflowControls(run: MobileAutomationRun): {
  resume: boolean
  cancel: boolean
} {
  if (!run.workflow) {
    return { resume: false, cancel: false }
  }
  return {
    resume: run.status === 'paused',
    cancel: ['dispatched', 'waiting_for_input', 'paused'].includes(run.status)
  }
}

/** One line per defined step; phones show workflows read-only. */
export function automationDefinitionStepLines(automation: MobileAutomation): string[] {
  return (automation.steps ?? []).map((step, index) => {
    const label =
      step.title?.trim() ||
      translate('automations.mobile.stepNumber', 'Step {{n}}', { n: index + 1 })
    const body =
      step.kind === 'approval'
        ? translate('automations.mobile.stepApprovalSummary', 'Approval: {{choices}}', {
            choices: choicesOf(step).join(' / ')
          })
        : preview(step.prompt ?? '')
    return `${index + 1}. ${label} — ${body}`
  })
}
