import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import type { DetectedWorktreeListResult } from '../../../shared/worktree/types'
import { getRepoIdFromWorktreeId } from '../../../shared/worktree/id'

// Workspaces the user removed in this run, by host: a scan that omits one of these does prove it gone.
const removedByHost = new Map<ExecutionHostId, Set<string>>()

export function noteWorkspaceRemovedInTopo(
  worktreeId: string,
  hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
): void {
  const removed = removedByHost.get(hostId) ?? new Set()
  removed.add(worktreeId)
  removedByHost.set(hostId, removed)
}

/** Paths are reused: a workspace listed again is a new one. */
export function forgetWorkspacesRemovedInTopo(
  hostId: ExecutionHostId,
  listedIds: Iterable<string>
): void {
  const removed = removedByHost.get(hostId)
  for (const id of removed ? listedIds : []) {
    removed?.delete(id)
  }
}

export function wasWorkspaceRemovedInTopo(hostId: ExecutionHostId, worktreeId: string): boolean {
  return removedByHost.get(hostId)?.has(worktreeId) === true
}

/** Tells the windows which absences are the user's own removals. */
export function withWorkspacesRemovedInTopo(
  hostId: ExecutionHostId,
  result: DetectedWorktreeListResult
): DetectedWorktreeListResult {
  const removedInTopo = [...(removedByHost.get(hostId) ?? [])].filter(
    (id) => getRepoIdFromWorktreeId(id) === result.repoId
  )
  return removedInTopo.length > 0 ? { ...result, removedInTopo } : result
}
