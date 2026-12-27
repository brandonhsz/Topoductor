import { useMemo } from 'react'
import { useShallow } from '@/store/shallow'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import {
  AI_VAULT_AGENTS,
  type AiVaultSession
} from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import { deriveAiVaultWorkspaceScopePaths } from '../../../../../shared/ai-vault/scanning/ai-vault-scope-paths'
import { filterAiVaultSessions } from '../../../../../shared/ai-vault/session-display/ai-vault-session-filters'
import { useAiVaultSessionRefresh } from '../ai-vault/scanning/ai-vault-session-refresh'
import { useAiVaultExecutionHostScope } from '../ai-vault/scope/ai-vault-host-scope'
import { useAiVaultPanelWorkspace } from '../ai-vault/scope/use-ai-vault-panel-workspace'
import { DEFAULT_AI_VAULT_SESSION_LIMIT } from '../../../lib/agent-session/history/ai-vault-session-limit'

export const WORKSPACE_SUMMARY_SESSION_LIMIT = 5

export type WorkspaceSummarySessions = {
  sessions: readonly AiVaultSession[]
  total: number
  loading: boolean
  error: string | null
}

/** The Agents panel's Workspace-scoped history read, so both share one scan and its cache. */
export function useWorkspaceSummarySessions(): WorkspaceSummarySessions {
  const { workspaceId, worktree } = useAiVaultPanelWorkspace(undefined)
  const allWorktrees = useAllWorktrees()
  const resumeTargetState = useAppStoreFields(
    ['projects', 'settings', 'folderWorkspaces', 'projectGroups', 'repos', 'worktreesByRepo'],
    useShallow((state) => ({
      projects: state.projects,
      settings: state.settings,
      folderWorkspaces: selectFolderWorkspaces(state),
      projectGroups: state.projectGroups,
      repos: state.repos,
      worktreesByRepo: selectWorktreesByRepo(state)
    }))
  )
  const { executionHostScope } = useAiVaultExecutionHostScope({
    activeWorktreeId: workspaceId,
    resumeTargetState
  })
  const scopePaths = useMemo(
    () => deriveAiVaultWorkspaceScopePaths(worktree ?? null, allWorktrees),
    [allWorktrees, worktree]
  )
  const { sessions, loading, error } = useAiVaultSessionRefresh(
    scopePaths,
    executionHostScope,
    DEFAULT_AI_VAULT_SESSION_LIMIT,
    true
  )
  const filtered = useMemo(
    () =>
      scopePaths.length === 0
        ? []
        : filterAiVaultSessions(sessions, {
            query: '',
            agents: AI_VAULT_AGENTS,
            scope: 'workspace',
            sort: 'updated',
            activeWorktreePaths: scopePaths,
            hideEmptySessions: true
          }),
    [scopePaths, sessions]
  )
  return {
    sessions: filtered.slice(0, WORKSPACE_SUMMARY_SESSION_LIMIT),
    total: filtered.length,
    loading,
    error
  }
}
