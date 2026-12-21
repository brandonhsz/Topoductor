import type { WorktreeMeta } from '../../../../shared/worktree/meta-types'
import { dismissLineageAdoptionOnDetach } from '../../../../shared/worktree/lineage/lineage-adoption'
import type { RuntimeStore } from '../../construction/runtime-store-contract'

type LineageTarget = Parameters<NonNullable<RuntimeStore['removeWorktreeLineage']>>[0]

/** Detaching from a parent also dismisses an adopted lineage, so it isn't offered again. */
export function detachWorktreeLineage(
  store: RuntimeStore,
  target: LineageTarget,
  worktreeId: string,
  updates: Partial<WorktreeMeta>
): void {
  store.removeWorktreeLineage?.(target)
  dismissLineageAdoptionOnDetach(store.getWorktreeMeta(worktreeId), updates)
}
