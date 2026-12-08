import type { WorktreeMeta } from '../meta-types'

/** A discovered worktree an agent of another workspace worked in, and the person has not refused. */
export function isLineageAdoptedWorktreeMeta(
  meta: Pick<WorktreeMeta, 'lineageAdoptedAt' | 'lineageAdoptionDismissedAt'> | undefined | null
): meta is Pick<WorktreeMeta, 'lineageAdoptionDismissedAt'> & { lineageAdoptedAt: number } {
  return typeof meta?.lineageAdoptedAt === 'number' && meta.lineageAdoptionDismissedAt === undefined
}

/** A discovered child exists in the list only through its parent; detaching hides it again. */
export function dismissLineageAdoptionOnDetach(
  meta: Pick<WorktreeMeta, 'lineageAdoptedAt' | 'lineageAdoptionDismissedAt'> | undefined | null,
  target: Pick<WorktreeMeta, 'lineageAdoptionDismissedAt'>
): void {
  if (isLineageAdoptedWorktreeMeta(meta)) {
    target.lineageAdoptionDismissedAt = Date.now()
  }
}
