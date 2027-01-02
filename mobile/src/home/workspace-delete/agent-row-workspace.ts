import type { AgentListRow } from '../../agents/agent-list-rows'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'

/** The workspace an agent row runs in, as its computer listed it; null for a bot's chat, a primary
 *  checkout Git can't remove, or a row Home holds no listing for. */
export function agentRowWorkspace(
  info: Readonly<Record<string, HostWorktreeInfo>>,
  row: AgentListRow
): Worktree | null {
  const host = info[row.hostId]
  if (!host || row.entry.bot) {
    return null
  }
  const executionHost = row.entry.executionHost?.id
  const rows = executionHost
    ? (host.relayedRows ?? [])
        .filter((relayed) => relayed.host.id === executionHost)
        .flatMap((relayed) => relayed.rows)
    : (host.rows ?? [])
  const found = rows.find((candidate) => candidate.worktreeId === row.entry.worktreeId)
  return found && found.isMainWorktree !== true && found.botHome !== true ? found : null
}
