import type { Worktree } from '../../worktree/types'
import { getWorktreeHostIdentity } from '../../worktree/host-qualified-identity'
import type { WorktreeStatus } from '../../worktree/row-display/worktree-status-rollup'
import type { HostSectionRow } from '../hosts/host-section-rows'
import type { WorktreeRow } from '../row-types'
import { lineageIdentities } from '../worktree-lineage-range'
import { isProjectSectionGroupKey } from './group-keys'

const INACTIVE_AFTER_MS = 24 * 60 * 60 * 1000
// One row costs what its line would.
const MIN_FOLDED_WORKSPACES = 2
const OPENED_KEY_PREFIX = 'inactive-opened:'

/** Untouched for a day with nothing unread; `isQuietWorktreeStatus` then says whether anything runs in it. */
export function isWorktreeUntouchedForADay(
  worktree: Pick<Worktree, 'isPinned' | 'isUnread' | 'lastActivityAt' | 'createdAt'>,
  now: number
): boolean {
  return (
    !worktree.isPinned &&
    !worktree.isUnread &&
    now - Math.max(worktree.lastActivityAt, worktree.createdAt ?? 0) > INACTIVE_AFTER_MS
  )
}

/** Nothing running, waiting or failed. */
export function isQuietWorktreeStatus(status: WorktreeStatus): boolean {
  return status === 'inactive' || status === 'active' || status === 'done'
}

function isFoldedFamily(
  family: readonly WorktreeRow[],
  isInactive: (identity: string) => boolean
): boolean {
  return family.every(
    (row) =>
      isInactive(getWorktreeHostIdentity(row.worktree)) &&
      // A folded parent's rows are absent; its children still count.
      (!row.lineageDescendantIdentities ||
        [...lineageIdentities(row.lineageDescendantIdentities)].every(isInactive))
  )
}

/** Moves each project's inactive workspaces, whole families only, under one line that starts folded. */
export function foldInactiveWorkspaces(args: {
  rows: HostSectionRow[]
  inactiveIdentities: ReadonlySet<string>
  collapsedGroups: ReadonlySet<string>
}): HostSectionRow[] {
  const { rows, inactiveIdentities, collapsedGroups } = args
  if (inactiveIdentities.size === 0) {
    return rows
  }
  const isInactive = (identity: string): boolean => inactiveIdentities.has(identity)
  const result: HostSectionRow[] = []
  let changed = false
  for (let start = 0; start < rows.length;) {
    const header = rows[start]!
    result.push(header)
    start += 1
    if (header.type !== 'header' || !isProjectSectionGroupKey(header.key)) {
      continue
    }
    const kept: HostSectionRow[] = []
    const folded: WorktreeRow[][] = []
    while (start < rows.length) {
      const row = rows[start]!
      if (row.type === 'header' || row.type === 'host-header') {
        break
      }
      if (row.type !== 'item' || row.depth > 0) {
        kept.push(row)
        start += 1
        continue
      }
      const family: WorktreeRow[] = [row]
      start += 1
      while (start < rows.length) {
        const child = rows[start]!
        if (child.type !== 'item' || child.depth === 0) {
          break
        }
        family.push(child)
        start += 1
      }
      const next = rows[start]
      const hasNestedFolder = next?.type === 'folder-workspace' && next.depth > 0
      if (!hasNestedFolder && isFoldedFamily(family, isInactive)) {
        folded.push(family)
      } else {
        kept.push(...family)
      }
    }
    if (folded.length < MIN_FOLDED_WORKSPACES) {
      // Rows keep their own order when nothing folds.
      result.push(...rows.slice(start - kept.length - folded.flat().length, start))
      continue
    }
    changed = true
    const scope = header.hostId ? `${header.hostId}:${header.key}` : header.key
    const toggleKey = `${OPENED_KEY_PREFIX}${scope}`
    const collapsed = !collapsedGroups.has(toggleKey)
    result.push(...kept, {
      type: 'inactive-workspaces',
      key: `inactive-workspaces:${scope}`,
      toggleKey,
      hostId: header.hostId ?? null,
      count: folded.length,
      collapsed,
      groupDepth: folded[0]![0]!.groupDepth
    })
    if (!collapsed) {
      result.push(...folded.flat())
    }
  }
  return changed ? result : rows
}
