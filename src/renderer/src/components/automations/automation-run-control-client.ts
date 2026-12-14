import type { AutomationRun } from '../../../../shared/automations/history/automation-run'
import {
  AUTOMATION_WORKFLOW_RUNTIME_CAPABILITY,
  AUTOMATION_WORKFLOW_UPDATE_REQUIRED_MESSAGE
} from '../../../../shared/automations/automation-runtime-capabilities'
import type { AutomationAuthorityRef } from '../../../../shared/automations/ownership/automation-owner-ref'
import type { AutomationOwnerPrecondition } from '../../../../shared/automations/ownership/automation-owner-precondition'
import { automationActionAvailability } from './hosts/automation-captured-owner'
import { assertAuthorityCapability } from './hosts/automation-capability-probe'
import { callAuthority } from './hosts/automation-scoped-list-client'
import type { SelectedAutomationRunHistoryOutcome } from './runs/use-selected-automation-run-history'
import type { Translate } from '@/i18n/use-translate'

export type AutomationRunOwner = {
  authority: AutomationAuthorityRef
  expectedOwner: AutomationOwnerPrecondition
}

/** The owner that listed a run, so reads and controls reach that host's copy and no other. */
export function automationRunHistoryOwner(
  history: SelectedAutomationRunHistoryOutcome,
  t: Translate
): AutomationRunOwner | null {
  const captured = history.capturedOwner
  const availability = captured ? automationActionAvailability(captured, 'history', t) : null
  if (availability?.kind === 'owned') {
    return { authority: availability.owner.authority, expectedOwner: availability.precondition }
  }
  const authority = captured?.authority ?? history.authority
  return availability?.kind === 'orphan-fenced' && authority
    ? { authority, expectedOwner: availability.precondition }
    : null
}

export type AutomationRunControl =
  | { action: 'resume' }
  | { action: 'cancel' }
  | { action: 'approve'; choice: string }

const METHODS = {
  resume: 'automation.runResume',
  cancel: 'automation.runCancel',
  approve: 'automation.runApprove'
} as const

export async function controlAutomationRun(
  owner: AutomationRunOwner,
  run: Pick<AutomationRun, 'automationId' | 'id'>,
  control: AutomationRunControl
): Promise<AutomationRun> {
  await assertAuthorityCapability(
    owner.authority,
    AUTOMATION_WORKFLOW_RUNTIME_CAPABILITY,
    AUTOMATION_WORKFLOW_UPDATE_REQUIRED_MESSAGE
  )
  const result = await callAuthority<{ run: AutomationRun }>(
    owner.authority,
    METHODS[control.action],
    {
      automationId: run.automationId,
      runId: run.id,
      expectedOwner: owner.expectedOwner,
      ...(control.action === 'approve' ? { choice: control.choice } : {})
    }
  )
  return result.run
}
