import type { DelegatedChildPredicate } from '../../../../../../shared/sidebar-list/sections/row-builders'
import { isCrossStoreWorkspaceLineage } from '../../../../../../shared/worktree/lineage/cross-store-lineage-records'
import { lineageStoreKeyOfRow } from '../../../../../../shared/worktree/lineage/cross-store-lineage-resolution'
import { isDelegatedLineage } from '../../../../../../shared/worktree/delegated-lineage'
import { folderLineageEdgeOf } from '../../../../../../shared/worktree/lineage/folder-lineage-parents'
import { workspaceKeyOfRow } from '../../../../../../shared/worktree/lineage/lineage-row-identity'
import { getProjectedWorktreeLineage } from '../../../../../../shared/worktree/lineage/workspace-lineage-graph'
import type { AppState } from '../../../types'

type DelegatedLineageInputs = Pick<
  AppState,
  'worktreeLineageById' | 'workspaceLineageByChildKey' | 'crossStoreLineageByStoreKey'
>

let cached: { inputs: readonly unknown[]; predicate: DelegatedChildPredicate } | null = null

/** Rows orchestration created, read off the same records that nest them; stable while they are. */
export function selectIsDelegatedLineageChild(
  state: DelegatedLineageInputs
): DelegatedChildPredicate {
  const inputs = [
    state.worktreeLineageById,
    state.workspaceLineageByChildKey,
    state.crossStoreLineageByStoreKey
  ]
  if (cached && inputs.every((input, index) => input === cached?.inputs[index])) {
    return cached.predicate
  }
  const { worktreeLineageById, workspaceLineageByChildKey, crossStoreLineageByStoreKey } = state
  const predicate: DelegatedChildPredicate = (worktree) => {
    const key = workspaceKeyOfRow(worktree)
    const folderRecord = workspaceLineageByChildKey?.[key]
    const storeKey = lineageStoreKeyOfRow(worktree)
    const crossStore =
      storeKey === undefined ? undefined : crossStoreLineageByStoreKey?.[storeKey]?.[key]
    return isDelegatedLineage([
      getProjectedWorktreeLineage(worktree, worktreeLineageById),
      folderLineageEdgeOf(folderRecord, worktree.instanceId) ? folderRecord : null,
      isCrossStoreWorkspaceLineage(crossStore) ? crossStore : null
    ])
  }
  cached = { inputs, predicate }
  return predicate
}
