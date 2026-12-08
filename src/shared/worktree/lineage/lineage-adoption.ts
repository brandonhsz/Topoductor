import type { WorktreeMeta } from '../meta-types'

/** A discovered worktree an agent of another workspace worked in, and the person has not refused. */
export function isLineageAdoptedWorktreeMeta(
  meta: Pick<WorktreeMeta, 'lineageAdoptedAt' | 'lineageAdoptionDismissedAt'> | undefined | null
): meta is Pick<WorktreeMeta, 'lineageAdoptionDismissedAt'> & { lineageAdoptedAt: number } {
  return typeof meta?.lineageAdoptedAt === 'number' && meta.lineageAdoptionDismissedAt === undefined
}
