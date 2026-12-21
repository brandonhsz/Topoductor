import { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { appStoreActions } from '@/store/actions'
import { useAiVaultOriginalPaneActions } from '../ai-vault/session-actions/ai-vault-original-pane-actions'
import { openUncommittedEntry } from '../source-control/listing/open-uncommitted-entry'
import { useWorkspaceSummary } from './use-workspace-summary'
import { useWorkspaceSummarySessions } from './use-workspace-summary-sessions'
import { WorkspaceSummaryView, type WorkspaceSummaryActions } from './workspace-summary-view'

export default function WorkspaceSummaryPanel(): React.JSX.Element {
  const data = useWorkspaceSummary()
  const sessions = useWorkspaceSummarySessions()
  const { getSessionLiveState, getOriginalPaneTarget, jumpToOriginalPane } =
    useAiVaultOriginalPaneActions()
  const { worktreeId, worktreePath } = data
  const actions = useMemo<WorkspaceSummaryActions>(() => {
    const setTab = appStoreActions.setRightSidebarTab
    return {
      // Checks holds the review details and the create-PR composer.
      onShowChecks: () => setTab('checks'),
      onShowSourceControl: () => setTab('source-control'),
      onShowHistory: () => setTab('vault'),
      onOpenFile: (file) => {
        if (worktreeId && worktreePath) {
          // Same open as a Source Control row click in the selected workspace's panel.
          openUncommittedEntry(useAppStore.getState(), worktreeId, worktreePath, file.entry, {
            preview: true
          })
        }
      },
      onOpenSession: (session) => {
        if (!getOriginalPaneTarget(session)) {
          setTab('vault')
          return
        }
        void jumpToOriginalPane(session).then((opened) => {
          if (!opened) {
            setTab('vault')
          }
        })
      },
      getSessionLiveState
    }
  }, [getOriginalPaneTarget, getSessionLiveState, jumpToOriginalPane, worktreeId, worktreePath])
  return <WorkspaceSummaryView data={data} sessions={sessions} actions={actions} />
}
