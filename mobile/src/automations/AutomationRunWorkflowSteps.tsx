import { useState } from 'react'
import { Text, View } from 'react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useMobileColorScheme } from '../theme/use-mobile-color-scheme'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { AutomationButton } from './AutomationControls'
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
import { automationStyles as styles } from './automation-styles'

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
  useMobileColorScheme()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rows = automationRunStepRows(props.run)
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
      setError(automationErrorMessage(caught))
    } finally {
      setPending(false)
    }
  }
  return (
    <View style={styles.stack}>
      <Text style={styles.heading}>{t('automations.mobile.steps', 'Steps')}</Text>
      {rows.map((row, index) => (
        <View key={row.id} style={[styles.card, styles.stack]}>
          <Text style={styles.text}>{`${index + 1}. ${row.label}`}</Text>
          <Text style={styles.meta}>
            {`${
              row.kind === 'approval'
                ? t('automations.mobile.stepApproval', 'Approval')
                : t('automations.mobile.stepAgent', 'Agent')
            } · ${row.statusLabel}`}
          </Text>
          {row.detail ? (
            <Text selectable style={row.status === 'failed' ? styles.error : styles.meta}>
              {row.detail}
            </Text>
          ) : null}
          {row.choices ? (
            <View style={styles.wrap}>
              {row.choices.map((choice, at) => (
                <AutomationButton
                  key={choice}
                  label={choice}
                  primary={at === 0}
                  disabled={disabled}
                  onPress={() => void control({ action: 'approve', choice })}
                />
              ))}
            </View>
          ) : null}
        </View>
      ))}
      {controls.resume || controls.cancel ? (
        <View style={styles.wrap}>
          {controls.resume ? (
            <AutomationButton
              label={t('automations.mobile.resumeRun', 'Resume')}
              primary
              disabled={disabled}
              onPress={() => void control({ action: 'resume' })}
            />
          ) : null}
          {controls.cancel ? (
            <AutomationButton
              label={t('automations.mobile.cancelRun', 'Cancel run')}
              destructive
              disabled={disabled}
              onPress={() => void control({ action: 'cancel' })}
            />
          ) : null}
        </View>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  )
}
