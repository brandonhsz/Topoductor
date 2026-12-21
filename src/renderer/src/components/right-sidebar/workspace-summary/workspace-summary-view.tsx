import type React from 'react'
import { FolderGit2, FolderOpen, GitCompareArrows } from 'lucide-react'
import type { AgentDotState } from '@/components/agent/status/AgentStateDot'
import { useTranslate } from '@/i18n/use-translate'
import type { AiVaultSession } from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { WorkspaceSummaryData } from './use-workspace-summary'
import type { WorkspaceSummarySessions } from './use-workspace-summary-sessions'
import type { SummaryFile } from './workspace-summary-model'
import { SummaryNotice, SummarySection } from './summary-section'
import { SummaryReviewSectionView } from './summary-review-section'
import { SummaryBranchSection } from './summary-branch-section'
import { SummaryChangesSection } from './summary-changes-section'
import { SummarySessionsSection } from './summary-sessions-section'

export type WorkspaceSummaryActions = {
  onShowChecks: () => void
  onShowSourceControl: () => void
  onShowHistory: () => void
  onOpenFile: (file: SummaryFile) => void
  onOpenSession: (session: AiVaultSession) => void
  getSessionLiveState: (session: AiVaultSession) => AgentDotState | null
}

function FolderSection({
  kind,
  onShowSourceControl
}: {
  kind: 'folder-workspace' | 'plain-folder'
  onShowSourceControl: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <SummarySection title={t('workspaceSummary.folder.title', 'Folder')}>
      {kind === 'folder-workspace' ? (
        <SummaryNotice
          icon={<FolderGit2 />}
          action={{
            label: t('workspaceSummary.openSourceControl', 'Open Source Control'),
            icon: <GitCompareArrows />,
            onClick: onShowSourceControl
          }}
        >
          {t(
            'workspaceSummary.folder.workspace',
            'Each repository in this folder has its own branch, changes and pull requests.'
          )}
        </SummaryNotice>
      ) : (
        <SummaryNotice icon={<FolderOpen />}>
          {t(
            'workspaceSummary.folder.plain',
            'This folder is not a Git repository, so it has no branch, changes or pull request.'
          )}
        </SummaryNotice>
      )}
    </SummarySection>
  )
}

export function WorkspaceSummaryView({
  data,
  sessions,
  actions
}: {
  data: Pick<WorkspaceSummaryData, 'kind' | 'review' | 'branch' | 'changes'>
  sessions: WorkspaceSummarySessions
  actions: WorkspaceSummaryActions
}): React.JSX.Element {
  const t = useTranslate()
  if (data.kind === 'none') {
    return (
      <div className="px-4 py-6">
        <div className="text-sm font-medium text-foreground">
          {t('workspaceSummary.noWorkspace.title', 'No workspace selected')}
        </div>
        <div className="mt-1 text-xs text-muted-foreground">
          {t('workspaceSummary.noWorkspace.body', 'Select a workspace to see its summary.')}
        </div>
      </div>
    )
  }
  return (
    <div
      className="scrollbar-sleek flex h-full min-h-0 flex-col overflow-y-auto bg-sidebar"
      data-testid="workspace-summary"
    >
      {data.kind === 'git' ? (
        <>
          <SummaryReviewSectionView
            section={data.review}
            onShowChecks={actions.onShowChecks}
            onShowSourceControl={actions.onShowSourceControl}
          />
          {data.branch ? <SummaryBranchSection branch={data.branch} /> : null}
          <SummaryChangesSection
            changes={data.changes}
            onOpenFile={actions.onOpenFile}
            onShowSourceControl={actions.onShowSourceControl}
          />
        </>
      ) : (
        <FolderSection kind={data.kind} onShowSourceControl={actions.onShowSourceControl} />
      )}
      <SummarySessionsSection
        sessions={sessions}
        getLiveState={actions.getSessionLiveState}
        onOpenSession={actions.onOpenSession}
        onShowHistory={actions.onShowHistory}
      />
    </div>
  )
}
