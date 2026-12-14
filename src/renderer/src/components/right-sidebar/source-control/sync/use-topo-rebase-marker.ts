import { useEffect } from 'react'
import type { GitUpstreamStatus } from '../../../../../../shared/git/status/git-status-types'
import type { SourceControlWorktreeOperationState } from '../panel/use-worktree-operation-state'
import type { TopoRebaseMarker } from '../panel/worktree-operation-store'
import { topoRebaseMarkerIsRetired, topoRebaseMarkerMatches } from './topo-rebase-marker'

/** After Topo's own rebase, hide Pull/Sync/FF/Push while the branch still diverges from the same tip. */
export function useTopoRebaseMarker({
  branchName,
  operationStore,
  topoRebase,
  remoteStatus
}: {
  branchName: string
  operationStore: SourceControlWorktreeOperationState['operationStore']
  topoRebase: TopoRebaseMarker | null
  remoteStatus: GitUpstreamStatus | undefined
}): boolean {
  const applies =
    topoRebase !== null && topoRebaseMarkerMatches(topoRebase, branchName, remoteStatus)
  const retired =
    topoRebase !== null && topoRebaseMarkerIsRetired(topoRebase, branchName, remoteStatus)
  // Readings right after the rebase are still pre-rebase ones; only a seen match arms mismatch retirement.
  const promote = applies && topoRebase?.state === 'done'
  const matchedBehind = remoteStatus?.behind
  useEffect(() => {
    const current = operationStore.getState().topoRebase
    if (retired) {
      operationStore.setState({ topoRebase: null })
    } else if (promote && current) {
      operationStore.setState({
        topoRebase: { ...current, state: 'active', behind: matchedBehind }
      })
    }
  }, [matchedBehind, operationStore, promote, retired])
  return applies && !retired
}
