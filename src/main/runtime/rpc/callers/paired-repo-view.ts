// A paired browser's repo view (Topo Cloud web sessions): its lists show only the chosen repos'
// worktrees and their groups. Folder workspaces sit in no repo, so they are hidden too.
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'
import {
  workspaceKeyOfRow,
  type WorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import type { AgentWorkspaceSet } from '../../workspaces/process-listing/agent-workspace-set'
import type { TopoRuntimeService } from '../../topo-runtime'
import type { RpcContext } from '../core'
import type { PairedRepoView } from './rpc-caller-scope'

export function pairedRepoViewOf(context: Pick<RpcContext, 'callerScope'>): PairedRepoView | null {
  const scope = context.callerScope
  return scope?.kind === 'runtime-paired' && scope.repoView ? scope.repoView : null
}

export function repoViewWorkspaceSet(
  runtime: Pick<TopoRuntimeService, 'listVisibleRepos'>,
  view: PairedRepoView
): { set: AgentWorkspaceSet; has: (id: string | null | undefined) => boolean } {
  const repoIds = new Set(view.repoIds)
  const groupIds = new Set<string>()
  for (const repo of runtime.listVisibleRepos()) {
    if (repoIds.has(repo.id) && repo.projectGroupId) {
      groupIds.add(repo.projectGroupId)
    }
  }
  const has = (id: string | null | undefined) => {
    const key = id ? workspaceKeyOfRow(id) : null
    return key?.startsWith('worktree:') === true && repoIds.has(worktreeRepoId(key))
  }
  return { set: { homeKey: 'folder:', keys: new Set(), repoIds, groupIds }, has }
}

function worktreeRepoId(key: WorkspaceKey): string {
  return getRepoIdFromWorktreeId(key.slice('worktree:'.length))
}
