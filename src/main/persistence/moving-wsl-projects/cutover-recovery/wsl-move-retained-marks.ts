/**
 * Writes the `topodRetained` mark on local project rows (mover design, section 4.5). Only this
 * machine's rows: the WSL host's own row carries the same id and is never marked.
 */
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import {
  sameTopodRetainedMarker,
  type TopodRetainedMarker
} from '../../../../shared/remote-runtime/topod-lifecycle/topod-retained-marker'
import type { PersistedState } from '../../../../shared/topo-profiles/persisted-state-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { isLocalWslMoveRow } from '../quiescence/wsl-move-scope-guard'

/** `marker: null` removes the mark. */
export type WslMoveRetainedMark = {
  kind: 'repo' | 'folder'
  id: string
  marker: TopodRetainedMarker | null
}

/** Mutates the rows in place, saving through `save` on change; returns how many changed. */
export function applyWslMoveRetainedMarks(
  state: Pick<PersistedState, 'repos' | 'folderWorkspaces'>,
  marks: readonly WslMoveRetainedMark[],
  save: (domains: ['repos', 'folderWorkspaces']) => void
): number {
  let changed = 0
  for (const mark of marks) {
    const rows: readonly (Repo | FolderWorkspace)[] =
      mark.kind === 'repo' ? state.repos : (state.folderWorkspaces ?? [])
    const row = rows.find((entry) => entry.id === mark.id && isLocalWslMoveRow(entry))
    const next = mark.marker ?? undefined
    if (!row || sameTopodRetainedMarker(row.topodRetained, next)) {
      continue
    }
    if (next) {
      row.topodRetained = { ...next }
    } else {
      delete row.topodRetained
    }
    changed++
  }
  if (changed > 0) {
    save(['repos', 'folderWorkspaces'])
  }
  return changed
}
