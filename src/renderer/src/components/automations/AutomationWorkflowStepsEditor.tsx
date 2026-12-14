import React from 'react'
import { ArrowDown, ArrowUp, Bot, Hand, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  MAX_AUTOMATION_STEPS,
  automationStepLabel,
  type AutomationStep
} from '../../../../shared/automations/workflow/automation-workflow-steps'
import type { AutomationDraft } from './authoring/AutomationEditorDialog'
import { AUTOMATION_EDITOR_SECTION_LABEL_CLASS } from './automation-page-parts'
import {
  AutomationAgentStepFields,
  AutomationApprovalStepFields
} from './AutomationWorkflowStepFields'
import {
  addAutomationDraftStep,
  moveAutomationDraftStep,
  removeAutomationDraftStep,
  replaceAutomationDraftStep
} from './automation-workflow-draft-steps'

type DraftChange = (updater: (current: AutomationDraft) => AutomationDraft) => void

function StepCard({
  steps,
  index,
  onDraftChange
}: {
  steps: readonly AutomationStep[]
  index: number
  onDraftChange: DraftChange
}): React.JSX.Element {
  const t = useTranslate()
  const step = steps[index]!
  const update = (next: (current: AutomationStep[]) => AutomationStep[]): void =>
    onDraftChange((current) => ({ ...current, steps: next(current.steps ?? []) }))
  const replace = (value: AutomationStep): void =>
    update((current) => replaceAutomationDraftStep(current, index, value))
  const label = automationStepLabel(step, index)
  return (
    <li className="space-y-3 rounded-md border border-border p-3">
      <div className="flex items-center gap-2">
        {step.kind === 'agent' ? (
          <Bot className="size-4 text-muted-foreground" aria-hidden />
        ) : (
          <Hand className="size-4 text-muted-foreground" aria-hidden />
        )}
        <span className="text-sm font-medium">{label}</span>
        <code className="rounded bg-muted px-1 font-mono text-[11px] text-muted-foreground">
          {step.id}
        </code>
        <span className="flex-1" />
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={index < 2}
          aria-label={t('automations.workflow.moveUp', 'Move {{step}} up', { step: label })}
          onClick={() => update((current) => moveAutomationDraftStep(current, index, -1))}
        >
          <ArrowUp />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={index < 1 || index >= steps.length - 1}
          aria-label={t('automations.workflow.moveDown', 'Move {{step}} down', { step: label })}
          onClick={() => update((current) => moveAutomationDraftStep(current, index, 1))}
        >
          <ArrowDown />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={index < 1}
          aria-label={t('automations.workflow.removeStep', 'Remove {{step}}', { step: label })}
          onClick={() => update((current) => removeAutomationDraftStep(current, index))}
        >
          <Trash2 />
        </Button>
      </div>
      {index === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t('automations.workflow.firstStep', 'Runs the prompt above.')}
        </p>
      ) : step.kind === 'agent' ? (
        <AutomationAgentStepFields
          step={step}
          canContinueSession={steps.slice(0, index).some((earlier) => earlier.kind === 'agent')}
          onChange={replace}
        />
      ) : (
        <AutomationApprovalStepFields step={step} onChange={replace} />
      )}
    </li>
  )
}

/** Follow-up steps after the main prompt; any step makes the automation a Chat workflow. */
export function AutomationWorkflowStepsEditor({
  draft,
  onDraftChange
}: {
  draft: AutomationDraft
  onDraftChange: DraftChange
}): React.JSX.Element {
  const t = useTranslate()
  const steps = draft.steps ?? []
  const add = (kind: AutomationStep['kind']): void =>
    onDraftChange((current) => ({
      ...current,
      surface: 'chat',
      steps: addAutomationDraftStep(current.steps, kind, current.prompt)
    }))
  return (
    <section className="mt-5 space-y-2" aria-label={t('automations.workflow.steps', 'Steps')}>
      <div className={`${AUTOMATION_EDITOR_SECTION_LABEL_CLASS} text-muted-foreground`}>
        {t('automations.workflow.followUps', 'Follow-up steps')}
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          'automations.workflow.editorHint',
          'Each step starts after the previous one finishes. Reference earlier replies with {{previous}} or {{byId}}. Workflows run in Chat.',
          { previous: '{{previous.output}}', byId: '{{steps.<id>.output}}' }
        )}
      </p>
      {steps.length > 1 ? (
        <ol className="space-y-2">
          {steps.map((step, index) => (
            <StepCard key={step.id} steps={steps} index={index} onDraftChange={onDraftChange} />
          ))}
        </ol>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={steps.length >= MAX_AUTOMATION_STEPS}
          onClick={() => add('agent')}
        >
          <Plus />
          {t('automations.workflow.addAgent', 'Agent step')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={steps.length >= MAX_AUTOMATION_STEPS}
          onClick={() => add('approval')}
        >
          <Plus />
          {t('automations.workflow.addApproval', 'Approval')}
        </Button>
      </div>
    </section>
  )
}
