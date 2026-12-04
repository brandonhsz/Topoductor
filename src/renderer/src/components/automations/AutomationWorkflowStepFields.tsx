import React, { useState } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { getAgentCatalog } from '@/lib/agent-catalog/agent-catalog'
import { useTranslate } from '@/i18n/use-translate'
import type {
  AutomationAgentStep,
  AutomationApprovalStep
} from '../../../../shared/automations/workflow/automation-workflow-steps'
import {
  isAutomationReturnsSchema,
  type AutomationReturnsSchema
} from '../../../../shared/automations/workflow/automation-step-returns'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import { Field } from './automation-page-parts'
import { parseAutomationChoiceList } from './automation-workflow-draft-steps'

const DEFAULT_AGENT = '__automation-default-agent__'

function withOptional<T extends object, K extends keyof T>(
  step: T,
  key: K,
  value: T[K] | undefined
): T {
  const next = { ...step }
  if (value === undefined) {
    delete next[key]
  } else {
    next[key] = value
  }
  return next
}

function ReturnsSchemaField({
  value,
  onChange
}: {
  value: AutomationReturnsSchema | undefined
  onChange: (value: AutomationReturnsSchema | undefined) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [text, setText] = useState(() => (value ? JSON.stringify(value, null, 2) : ''))
  const [invalid, setInvalid] = useState(false)
  const label = t('automations.workflow.returnsLabel', 'Structured result (JSON schema, optional)')
  return (
    <Field label={label}>
      <Textarea
        aria-label={label}
        aria-invalid={invalid || undefined}
        variant="code"
        className="min-h-16"
        placeholder={t(
          'automations.workflow.returnsPlaceholder',
          '{"type":"object","required":["ok"],"properties":{"ok":{"type":"boolean"}}}'
        )}
        value={text}
        onChange={(event) => {
          const next = event.target.value
          setText(next)
          if (!next.trim()) {
            setInvalid(false)
            onChange(undefined)
            return
          }
          let parsed: unknown
          try {
            parsed = JSON.parse(next)
          } catch {
            parsed = undefined
          }
          if (isAutomationReturnsSchema(parsed)) {
            onChange(parsed)
            setInvalid(false)
          } else {
            setInvalid(true)
          }
        }}
      />
      {invalid ? (
        <p className="text-xs text-destructive">
          {t('automations.workflow.returnsInvalid', 'Not a valid JSON schema yet.')}
        </p>
      ) : null}
    </Field>
  )
}

export function AutomationAgentStepFields({
  step,
  canContinueSession,
  onChange
}: {
  step: AutomationAgentStep
  canContinueSession: boolean
  onChange: (step: AutomationAgentStep) => void
}): React.JSX.Element {
  const t = useTranslate()
  const promptLabel = t('automations.workflow.stepPrompt', 'Prompt')
  const modelLabel = t('automations.workflow.stepModel', 'Model (optional)')
  const agentLabel = t('automations.workflow.stepAgent', 'Agent')
  return (
    <div className="space-y-3">
      <Field label={promptLabel}>
        <Textarea
          aria-label={promptLabel}
          className="min-h-20"
          value={step.prompt}
          onChange={(event) => onChange({ ...step, prompt: event.target.value })}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={agentLabel}>
          <Select
            value={step.agentId ?? DEFAULT_AGENT}
            onValueChange={(value) =>
              onChange(withOptional(step, 'agentId', isTuiAgent(value) ? value : undefined))
            }
          >
            <SelectTrigger size="sm" className="w-full" aria-label={agentLabel}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_AGENT}>
                {t('automations.workflow.sameAgent', 'Automation agent')}
              </SelectItem>
              {getAgentCatalog().map((agent) => (
                <SelectItem key={agent.id} value={agent.id}>
                  {agent.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={modelLabel}>
          <Input
            aria-label={modelLabel}
            className="h-8"
            value={step.model ?? ''}
            onChange={(event) =>
              onChange(withOptional(step, 'model', event.target.value.trim() || undefined))
            }
          />
        </Field>
      </div>
      {canContinueSession ? (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox
            checked={step.continueSession === true}
            onCheckedChange={(checked) =>
              onChange(withOptional(step, 'continueSession', checked === true ? true : undefined))
            }
          />
          {t('automations.workflow.continueSession', 'Continue in the previous step’s chat')}
        </label>
      ) : null}
      <ReturnsSchemaField
        value={step.returns}
        onChange={(returns) => onChange(withOptional(step, 'returns', returns))}
      />
    </div>
  )
}

export function AutomationApprovalStepFields({
  step,
  onChange
}: {
  step: AutomationApprovalStep
  onChange: (step: AutomationApprovalStep) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [choices, setChoices] = useState(() => step.choices?.join(', ') ?? '')
  const [stops, setStops] = useState(() => step.stopChoices?.join(', ') ?? '')
  const questionLabel = t('automations.workflow.approvalQuestion', 'Question')
  const detailLabel = t('automations.workflow.approvalDetail', 'Details (optional)')
  const choicesLabel = t(
    'automations.workflow.approvalChoices',
    'Choices (default: Approve, Reject)'
  )
  const stopsLabel = t('automations.workflow.approvalStops', 'Choices that stop the run')
  const timeoutLabel = t('automations.workflow.approvalTimeout', 'Stop after (minutes, optional)')
  return (
    <div className="space-y-3">
      <Field label={questionLabel}>
        <Input
          aria-label={questionLabel}
          className="h-8"
          value={step.title}
          onChange={(event) => onChange({ ...step, title: event.target.value })}
        />
      </Field>
      <Field label={detailLabel}>
        <Textarea
          aria-label={detailLabel}
          className="min-h-12"
          value={step.detail ?? ''}
          onChange={(event) =>
            onChange(withOptional(step, 'detail', event.target.value || undefined))
          }
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={choicesLabel}>
          <Input
            aria-label={choicesLabel}
            className="h-8"
            placeholder={t('automations.workflow.defaultChoices', 'Approve, Reject')}
            value={choices}
            onChange={(event) => {
              setChoices(event.target.value)
              onChange(withOptional(step, 'choices', parseAutomationChoiceList(event.target.value)))
            }}
          />
        </Field>
        <Field label={stopsLabel}>
          <Input
            aria-label={stopsLabel}
            className="h-8"
            placeholder={
              step.choices?.length ? '' : t('automations.workflow.defaultStopChoice', 'Reject')
            }
            value={stops}
            onChange={(event) => {
              setStops(event.target.value)
              onChange(
                withOptional(step, 'stopChoices', parseAutomationChoiceList(event.target.value))
              )
            }}
          />
        </Field>
      </div>
      <Field label={timeoutLabel} className="max-w-48">
        <Input
          aria-label={timeoutLabel}
          className="h-8"
          inputMode="numeric"
          value={step.timeoutMinutes === undefined ? '' : String(step.timeoutMinutes)}
          onChange={(event) => {
            const minutes = Number.parseInt(event.target.value, 10)
            onChange(
              withOptional(
                step,
                'timeoutMinutes',
                Number.isFinite(minutes) && minutes > 0 ? minutes : undefined
              )
            )
          }}
        />
      </Field>
    </div>
  )
}
