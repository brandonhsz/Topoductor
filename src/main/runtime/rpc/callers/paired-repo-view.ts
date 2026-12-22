// A paired browser's repo view (Topo Cloud web sessions): its lists show only the chosen repos'
// worktrees and their groups. Folder workspaces sit in no repo, so they are hidden too, except a
// private-folder session's own one.
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'
import {
  folderWorkspaceKey,
  workspaceKeyOfRow,
  type WorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import type { AgentWorkspaceSet } from '../../workspaces/process-listing/agent-workspace-set'
import type { RpcContext } from '../core'
import type { PairedRepoView } from './rpc-caller-scope'

export function pairedRepoViewOf(context: Pick<RpcContext, 'callerScope'>): PairedRepoView | null {
  const scope = context.callerScope
  return scope?.kind === 'runtime-paired' && scope.repoView ? scope.repoView : null
}

export function repoViewWorkspaceSet(
  runtime: {
    listVisibleRepos(): readonly { id: string; projectGroupId?: string | null }[]
    listVisibleFolderWorkspaces(): readonly { id: string; projectGroupId: string }[]
  },
  view: PairedRepoView
): { set: AgentWorkspaceSet; has: (id: string | null | undefined) => boolean } {
  const repoIds = new Set(view.repoIds)
  const groupIds = new Set<string>()
  for (const repo of runtime.listVisibleRepos()) {
    if (repoIds.has(repo.id) && repo.projectGroupId) {
      groupIds.add(repo.projectGroupId)
    }
  }
  const folderKeys = new Set((view.folderWorkspaceIds ?? []).map(folderWorkspaceKey))
  if (folderKeys.size > 0) {
    for (const folder of runtime.listVisibleFolderWorkspaces()) {
      if (folderKeys.has(folderWorkspaceKey(folder.id))) {
        groupIds.add(folder.projectGroupId)
      }
    }
  }
  const has = (id: string | null | undefined) => {
    const key = id ? workspaceKeyOfRow(id) : null
    if (key && folderKeys.has(key)) {
      return true
    }
    return key?.startsWith('worktree:') === true && repoIds.has(worktreeRepoId(key))
  }
  return { set: { homeKey: 'folder:', keys: folderKeys, repoIds, groupIds }, has }
}

function worktreeRepoId(key: WorkspaceKey): string {
  return getRepoIdFromWorktreeId(key.slice('worktree:'.length))
}
