import React from 'react'
import { KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import {
  AutomationRunErrorNotice,
  AutomationRunProviderDetails,
  AutomationRunWaitingNotice
} from '../automation-page-parts'

/** Why the run stopped or is blocked: credentials, failure, a pause, or a wait on the user. */
export function AutomationRunStateNotices({
  run,
  errorText,
  content,
  hostLabel,
  onSignIn,
  onOpenWorkspace
}: {
  run: AutomationRun
  errorText: string | null
  content: string
  hostLabel: string
  onSignIn?: () => void
  /** Absent when the run's workspace can't be opened from here. */
  onOpenWorkspace?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (run.status === 'waiting_for_input') {
    return (
      <AutomationRunWaitingNotice
        run={run}
        onOpen={run.waitingForInput?.kind !== 'workflow_approval' ? onOpenWorkspace : undefined}
      />
    )
  }
  if (run.status === 'skipped_needs_interactive_auth') {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
      >
        <span className="min-w-0 flex-1">
          {errorText ??
            t(
              'auto.components.automations.runIdentity.needsCredentials',
              '{{host}} needs credentials to reconnect, so this run did not start.',
              { host: hostLabel }
            )}
        </span>
        {onSignIn ? (
          <Button type="button" variant="outline" size="xs" onClick={onSignIn}>
            <KeyRound className="size-3.5" />
            {t('auto.components.automations.runIdentity.signIn', 'Sign in to {{host}}', {
              host: hostLabel
            })}
          </Button>
        ) : null}
      </div>
    )
  }
  if (run.status === 'dispatch_failed') {
    return (
      <AutomationRunErrorNotice
        label={t('auto.components.automations.runIdentity.runFailed', 'Run failed.')}
        error={
          errorText ??
          t(
            'auto.components.automations.runIdentity.noFailureReason',
            'This run did not start, and no reason was recorded.'
          )
        }
        details={<AutomationRunProviderDetails key={run.id} run={run} shown={errorText} />}
      />
    )
  }
  // A paused workflow keeps its reason out of Output, which shows what the agent printed.
  if (run.status === 'paused' && errorText && content !== errorText) {
    return (
      <AutomationRunErrorNotice
        label={t('auto.components.automations.AutomationsPage.runError', 'Error:')}
        error={errorText}
      />
    )
  }
  return null
}
