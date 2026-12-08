import React, { useState } from 'react'
import {
  CheckCircle2,
  ChevronRight,
  Circle,
  Hand,
  Loader2,
  PauseCircle,
  XCircle
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/class-names'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import {
  isFinalAutomationRunStatus,
  type AutomationRun
} from '../../../../shared/automations/history/automation-run'
import {
  activeAutomationStepIndex,
  type AutomationRunStepRecord,
  type AutomationRunStepStatus
} from '../../../../shared/automations/workflow/automation-run-workflow'
import {
  approvalStepChoices,
  approvalStepStopChoices,
  automationStepLabel,
  type AutomationStep
} from '../../../../shared/automations/workflow/automation-workflow-steps'
import {
  automationRunHistoryOwner,
  controlAutomationRun,
  type AutomationRunControl
} from './automation-run-control-client'
import type { SelectedAutomationRunHistoryOutcome } from './runs/use-selected-automation-run-history'
import { AUTOMATION_EDITOR_SECTION_LABEL_CLASS } from './automation-page-parts'

function stepStatusLabel(status: AutomationRunStepStatus, t: Translate): string {
  switch (status) {
    case 'pending':
      return t('automations.workflow.stepPending', 'Not started')
    case 'running':
      return t('automations.workflow.stepRunning', 'Running')
    case 'waiting':
      return t('automations.workflow.stepWaiting', 'Waiting for you')
    case 'completed':
      return t('automations.workflow.stepCompleted', 'Done')
    case 'failed':
      return t('automations.workflow.stepFailed', 'Failed')
    case 'cancelled':
      return t('automations.workflow.stepCancelled', 'Stopped')
  }
}

function StepStatusIcon({ status }: { status: AutomationRunStepStatus }): React.JSX.Element {
  switch (status) {
    case 'completed':
      return <CheckCircle2 className="size-4 text-muted-foreground" aria-hidden />
    case 'running':
      return <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
    case 'waiting':
      return <Hand className="size-4 text-status-warning-text" aria-hidden />
    case 'failed':
      return <PauseCircle className="size-4 text-destructive" aria-hidden />
    case 'cancelled':
      return <XCircle className="size-4 text-muted-foreground" aria-hidden />
    case 'pending':
      return <Circle className="size-4 text-muted-foreground" aria-hidden />
  }
}

function StepOutput({ record }: { record: AutomationRunStepRecord }): React.JSX.Element | null {
  const t = useTranslate()
  const output =
    record.structured !== undefined ? JSON.stringify(record.structured, null, 2) : record.output
  if (!output?.trim() || record.choice) {
    return null
  }
  return (
    <Collapsible className="mt-1">
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" size="xs" className="group">
          <ChevronRight className="transition-transform group-data-[state=open]:rotate-90 motion-reduce:transition-none" />
          {record.structured !== undefined
            ? t('automations.workflow.result', 'Result')
            : t('automations.workflow.output', 'Output')}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <pre className="scrollbar-sleek mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-2 font-mono text-xs text-foreground">
          {output}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  )
}

function StepRow({
  step,
  index,
  record,
  waiting,
  pending,
  onControl
}: {
  step: AutomationStep
  index: number
  record: AutomationRunStepRecord | undefined
  waiting: boolean
  pending: boolean
  onControl: (control: AutomationRunControl) => void
}): React.JSX.Element {
  const t = useTranslate()
  const status = record?.status ?? 'pending'
  const stops = step.kind === 'approval' ? approvalStepStopChoices(step) : []
  return (
    <li className="flex gap-2.5 rounded-md border border-border px-3 py-2">
      <span className="mt-0.5 shrink-0">
        <StepStatusIcon status={status} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-sm font-medium">{automationStepLabel(step, index)}</span>
          <span className="text-xs text-muted-foreground">
            {step.kind === 'approval'
              ? t('automations.workflow.kindApproval', 'Approval')
              : t('automations.workflow.kindAgent', 'Agent')}
            {' · '}
            {stepStatusLabel(status, t)}
            {record && record.attempt > 0
              ? ` · ${t('automations.workflow.attempt', 'attempt {{n}}', { n: record.attempt + 1 })}`
              : ''}
          </span>
        </div>
        {step.kind === 'approval' && (waiting || step.detail) ? (
          <p className="mt-0.5 text-xs text-muted-foreground">{step.detail ?? step.title}</p>
        ) : null}
        {record?.choice ? (
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('automations.workflow.answered', 'Answered: {{choice}}', { choice: record.choice })}
          </p>
        ) : null}
        {record?.error && status !== 'completed' ? (
          <p
            className={cn(
              'mt-0.5 text-xs',
              status === 'running' ? 'text-muted-foreground' : 'text-destructive'
            )}
          >
            {record.error}
          </p>
        ) : null}
        {waiting && step.kind === 'approval' ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {approvalStepChoices(step).map((choice, at) => (
              <Button
                key={choice}
                type="button"
                size="xs"
                variant={at === 0 && !stops.includes(choice) ? 'default' : 'outline'}
                disabled={pending}
                onClick={() => onControl({ action: 'approve', choice })}
              >
                {choice}
              </Button>
            ))}
          </div>
        ) : null}
        {record ? <StepOutput record={record} /> : null}
      </div>
    </li>
  )
}

/** Per-step progress of a workflow run, with its approval, resume and cancel controls. */
export function AutomationRunWorkflowTimeline({
  run,
  history,
  className
}: {
  run: AutomationRun
  history: SelectedAutomationRunHistoryOutcome
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const [pending, setPending] = useState(false)
  const workflow = run.workflow
  if (!workflow) {
    return null
  }
  const owner = automationRunHistoryOwner(history, t)
  const active = activeAutomationStepIndex(workflow)
  const waitingIndex =
    run.status === 'waiting_for_input' && workflow.steps[active]?.kind === 'approval' ? active : -1
  const control = (request: AutomationRunControl): void => {
    if (!owner || pending) {
      return
    }
    setPending(true)
    controlAutomationRun(owner, run, request)
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : String(error))
      })
      .finally(() => setPending(false))
  }
  const cancellable =
    !isFinalAutomationRunStatus(run.status) &&
    run.status !== 'pending' &&
    run.status !== 'dispatching'
  return (
    <section
      className={cn('space-y-2', className)}
      aria-label={t('automations.workflow.steps', 'Steps')}
    >
      <div className="flex items-center gap-2">
        <h3 className={cn(AUTOMATION_EDITOR_SECTION_LABEL_CLASS, 'flex-1 text-muted-foreground')}>
          {t('automations.workflow.steps', 'Steps')}
        </h3>
        {run.status === 'paused' ? (
          <Button
            type="button"
            size="xs"
            disabled={!owner || pending}
            onClick={() => control({ action: 'resume' })}
          >
            {t('automations.workflow.resume', 'Resume')}
          </Button>
        ) : null}
        {cancellable ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={!owner || pending}
            onClick={() => control({ action: 'cancel' })}
          >
            {t('automations.workflow.cancelRun', 'Cancel run')}
          </Button>
        ) : null}
      </div>
      <ol className="space-y-2">
        {workflow.steps.map((step, index) => (
          <StepRow
            key={step.id}
            step={step}
            index={index}
            record={workflow.records[index]}
            waiting={index === waitingIndex}
            pending={pending || !owner}
            onControl={control}
          />
        ))}
      </ol>
    </section>
  )
}
