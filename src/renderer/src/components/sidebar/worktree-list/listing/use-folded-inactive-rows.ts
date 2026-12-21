import { useMemo } from 'react'
import { useNow } from '@/lib/window-activity/use-now'
import { useWorktreeStatusMatches } from '../../workspace-card/activity/worktree-status-match-selector'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { HostSectionRow } from '../../../../../../shared/sidebar-list/hosts/host-section-rows'
import { foldInactiveWorkspaces } from '../../../../../../shared/sidebar-list/sections/inactive-workspace-fold'
import type { Worktree } from '../../../../../../shared/worktree/types'
import {
  createQuietCandidateSelector,
  inactiveIdentitiesOf,
  inactiveWorkspaceCandidates
} from './inactive-sidebar-workspaces'

const DAY_PASSED_CHECK_MS = 10 * 60_000
const NO_WORKTREES: readonly Worktree[] = []

export function useFoldedInactiveRows(
  rows: HostSectionRow[],
  args: {
    readonly enabled: boolean
    readonly visibleWorktrees: readonly Worktree[]
    readonly repoMap: ReadonlyMap<string, Repo>
    readonly defaultHostId: ExecutionHostId
    readonly collapsedGroups: ReadonlySet<string>
    readonly currentWorktreeId: string | null
    readonly revealWorktreeId: string | null
    readonly agentSendTargetWorktreeId: string | null
  }
): HostSectionRow[] {
  const { repoMap, defaultHostId, collapsedGroups } = args
  const { currentWorktreeId, revealWorktreeId, agentSendTargetWorktreeId } = args
  const worktrees = args.enabled ? args.visibleWorktrees : NO_WORKTREES
  const now = useNow(DAY_PASSED_CHECK_MS, args.enabled)
  const candidates = useMemo(
    () =>
      inactiveWorkspaceCandidates({
        worktrees,
        repoMap,
        defaultHostId,
        keptIds: [currentWorktreeId, revealWorktreeId, agentSendTargetWorktreeId],
        now
      }),
    [
      worktrees,
      repoMap,
      defaultHostId,
      currentWorktreeId,
      revealWorktreeId,
      agentSendTargetWorktreeId,
      now
    ]
  )
  const selectQuiet = useMemo(() => createQuietCandidateSelector(candidates), [candidates])
  const quietKeys = useWorktreeStatusMatches(selectQuiet)
  return useMemo(
    () =>
      foldInactiveWorkspaces({
        rows,
        inactiveIdentities: inactiveIdentitiesOf(candidates, quietKeys),
        collapsedGroups
      }),
    [rows, candidates, quietKeys, collapsedGroups]
  )
}
