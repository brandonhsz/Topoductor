import type { AppState } from '@/store/types'
import {
  getWorktreeExecutionHostId,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { LineageChildRef } from '../../../../../../shared/sidebar-list/row-types'
import {
  isQuietWorktreeStatus,
  isWorktreeUntouchedForADay
} from '../../../../../../shared/sidebar-list/sections/inactive-workspace-fold'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { getWorktreeHostIdentity } from '../../../../../../shared/worktree/host-qualified-identity'
import { worktreeActivityKey } from '../../workspace-card/activity/use-worktree-activity-statuses'
import { createWorktreeStatusMatchSelector } from '../../workspace-card/activity/worktree-status-match-selector'

type InactiveCandidate = { identity: string; ref: LineageChildRef }

/** `keptIds` stay listed whatever their state: the open workspace and any the list was asked to show. */
export function inactiveWorkspaceCandidates(args: {
  worktrees: readonly Worktree[]
  repoMap: ReadonlyMap<string, Repo>
  defaultHostId: ExecutionHostId
  keptIds: readonly (string | null | undefined)[]
  now: number
}): InactiveCandidate[] {
  const kept = new Set(args.keptIds)
  return args.worktrees
    .filter((worktree) => !kept.has(worktree.id) && isWorktreeUntouchedForADay(worktree, args.now))
    .map((worktree) => ({
      identity: getWorktreeHostIdentity(worktree),
      ref: {
        id: worktree.id,
        hostId: getWorktreeExecutionHostId(
          worktree,
          args.repoMap.get(worktree.repoId),
          args.defaultHostId
        )
      }
    }))
}

export function createQuietCandidateSelector(
  candidates: readonly InactiveCandidate[]
): (state: AppState) => ReadonlySet<string> {
  return createWorktreeStatusMatchSelector(
    candidates.map(({ ref }) => ref),
    isQuietWorktreeStatus
  )
}

export function inactiveIdentitiesOf(
  candidates: readonly InactiveCandidate[],
  quietKeys: ReadonlySet<string>
): ReadonlySet<string> {
  return new Set(
    candidates
      .filter(({ ref }) => quietKeys.has(worktreeActivityKey(ref)))
      .map(({ identity }) => identity)
  )
}
