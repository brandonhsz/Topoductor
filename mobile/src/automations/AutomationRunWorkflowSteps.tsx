import { useState } from 'react'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { ListRow } from '../components/list/ListGroup'
import { SettingsNote, SettingsSection } from '../settings/settings-screen-frame'
import {
  automationRunApproveWrite,
  automationRunCancelWrite,
  automationRunResumeWrite
} from './automation-operations'
import { automationErrorMessage } from './automation-error'
import type { MobileAutomationRun } from './automation-reply-schema'
import {
  automationRunStepRows,
  automationRunWorkflowControls
} from './automation-run-workflow-presentation'
import type { AutomationRunScope } from './use-automation-runs'
import type { AutomationOwnerPrecondition } from '../../../src/shared/automations/ownership/automation-owner-precondition'

type RunControl =
  | { action: 'resume' }
  | { action: 'cancel' }
  | { action: 'approve'; choice: string }

async function sendRunControl(
  client: RpcClient,
  params: { automationId: string; runId: string; expectedOwner?: AutomationOwnerPrecondition },
  control: RunControl
): Promise<void> {
  if (control.action === 'approve') {
    automationRunApproveWrite.interpret(
      await automationRunApproveWrite.request(client, { ...params, choice: control.choice })
    )
  } else if (control.action === 'resume') {
    automationRunResumeWrite.interpret(await automationRunResumeWrite.request(client, params))
  } else {
    automationRunCancelWrite.interpret(await automationRunCancelWrite.request(client, params))
  }
}

/** Read-only step list of a workflow run, with its approval, resume and cancel actions. */
export function AutomationRunWorkflowSteps(props: {
  run: MobileAutomationRun
  client: RpcClient | null
  connected: boolean
  scope: AutomationRunScope
  onChanged: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rows = automationRunStepRows(props.run, t)
  if (!rows) {
    return null
  }
  const controls = automationRunWorkflowControls(props.run)
  const expectedOwner =
    props.scope?.automationId === props.run.automationId ? props.scope.expectedOwner : undefined
  const disabled = pending || !props.connected || !props.client
  async function control(request: RunControl) {
    if (!props.client || pending) {
      return
    }
    setPending(true)
    setError(null)
    try {
      await sendRunControl(
        props.client,
        {
          automationId: props.run.automationId,
          runId: props.run.id,
          ...(expectedOwner ? { expectedOwner } : {})
        },
        request
      )
      props.onChanged()
    } catch (caught) {
      setError(automationErrorMessage(caught, t))
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <SettingsSection
        title={t('automations.mobile.steps', 'Steps')}
        footer={error ? <SettingsNote error>{error}</SettingsNote> : undefined}
      >
        {rows.flatMap((row, index) => [
          <ListRow
            key={row.id}
            marker={String(index + 1)}
            title={row.label}
            wrapTitle
            subtitle={[
              `${
                row.kind === 'approval'
                  ? t('automations.mobile.stepApproval', 'Approval')
                  : t('automations.mobile.stepAgent', 'Agent')
              } · ${row.statusLabel}`,
              row.detail
            ]
              .filter(Boolean)
              .join('\n')}
            subtitleLines={6}
            subtitleColor={row.status === 'failed' ? colors.statusRed : undefined}
          />,
          ...(row.choices ?? []).map((choice) => (
            <ListRow
              key={`${row.id}:${choice}`}
              title={choice}
              accent
              disabled={disabled}
              onPress={() => void control({ action: 'approve', choice })}
            />
          ))
        ])}
      </SettingsSection>
      {controls.resume || controls.cancel ? (
        <SettingsSection>
          {controls.resume ? (
            <ListRow
              title={t('automations.mobile.resumeRun', 'Resume')}
              accent
              disabled={disabled}
              onPress={() => void control({ action: 'resume' })}
            />
          ) : null}
          {controls.cancel ? (
            <ListRow
              title={t('automations.mobile.cancelRun', 'Cancel run')}
              destructive
              disabled={disabled}
              onPress={() => void control({ action: 'cancel' })}
            />
          ) : null}
        </SettingsSection>
      ) : null}
    </>
  )
}
