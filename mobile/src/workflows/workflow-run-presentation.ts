import type { Translate } from '../i18n/mobile-i18n'
import type { MobilePalette } from '../theme/mobile-theme'
import type { PhoneWorkflowRunStatus } from './workflow-run-operations'

/** The folder a run's workspace lives in, from its `repo::/path` id. */
export function workspaceName(worktreeId: string): string {
  const path = worktreeId.split('::').pop() ?? worktreeId
  return path.split(/[\\/]/).findLast(Boolean) ?? path
}

export function workflowStatusColor(
  status: PhoneWorkflowRunStatus,
  pendingCount: number,
  colors: MobilePalette
): string {
  if (status === 'waiting' || pendingCount > 0) {
    return colors.agentQuestion
  }
  switch (status) {
    case 'running':
      return colors.agentWorking
    case 'completed':
      return colors.agentDone
    case 'failed':
      return colors.statusRed
    case 'stopped':
      return colors.textMuted
  }
}

export function workflowStatusLabel(
  status: PhoneWorkflowRunStatus,
  pendingCount: number,
  t: Translate
): string {
  if (status === 'waiting' || pendingCount > 0) {
    return t('home.workflows.status.waiting', 'Your turn')
  }
  switch (status) {
    case 'running':
      return t('home.workflows.status.running', 'Running')
    case 'completed':
      return t('home.workflows.status.completed', 'Done')
    case 'failed':
      return t('home.workflows.status.failed', 'Failed')
    case 'stopped':
      return t('home.workflows.status.stopped', 'Stopped')
  }
}
