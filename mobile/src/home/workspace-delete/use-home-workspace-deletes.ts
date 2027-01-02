import { useCallback, useMemo } from 'react'
import { useTransientToast } from '../../components/feedback/TransientToast'
import type { AgentListRow } from '../../agents/agent-list-rows'
import type { HomeWorkspaceRow } from '../home-project-groups'
import type { MobileHomeData } from '../use-mobile-home-data'
import { agentRowWorkspace } from './agent-row-workspace'
import { useHomeWorkspaceDelete } from './use-home-workspace-delete'

/** Delete workspace from Home's lists: an agent row's menu and a project row's hold. */
export function useHomeWorkspaceDeletes(data: MobileHomeData) {
  const { allClients, worktreeInfo, refreshAgents } = data
  const clientOf = useCallback(
    (pairedHostId: string) =>
      allClients.find((entry) => entry.hostId === pairedHostId)?.client ?? null,
    [allClients]
  )
  const onDeleted = useCallback(() => void refreshAgents(), [refreshAgents])
  const { message, showToast } = useTransientToast()
  const notify = useCallback((text: string) => void showToast(text), [showToast])
  const { ask, sheet } = useHomeWorkspaceDelete({ clientOf, onDeleted, notify })
  const agentRows = useMemo(
    () => ({
      can: (row: AgentListRow) => agentRowWorkspace(worktreeInfo, row) !== null,
      ask: (row: AgentListRow) => {
        const workspace = agentRowWorkspace(worktreeInfo, row)
        if (workspace) {
          ask({ pairedHostId: row.hostId, row: workspace })
        }
      }
    }),
    [ask, worktreeInfo]
  )
  const projectRow = useCallback(
    (entry: HomeWorkspaceRow) =>
      ask({ pairedHostId: entry.hostId, row: entry.row, computer: entry.computer }),
    [ask]
  )
  return { agentRows, projectRow, sheet, message }
}
