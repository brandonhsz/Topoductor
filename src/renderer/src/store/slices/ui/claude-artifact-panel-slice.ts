import type {
  ClaudeArtifactChangesPage,
  ClaudeArtifactRenderMode
} from '../../../../../shared/artifacts/claude-artifacts'
import type { NativeChatClaudeArtifactKind } from '../../../../../shared/native-chat/tools/native-chat-claude-artifacts'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AppStoreGet as UISliceGet, AppStoreSet as UISliceSet } from '../../types'

/** Where the panel was opened from: the host that holds the record, and the chat that shows it. */
export type ClaudeArtifactPanelOrigin = {
  target: RuntimeClientTarget
  /** The chat tab that draws the panel beside itself; null draws it over the app. */
  hostKey: string | null
  worktreeId: string | null
  /** What the opener already knew, so a host without the record still shows something. */
  artifact?: {
    artifactUrl: string
    title: string | null
    kind: NativeChatClaudeArtifactKind
    renderMode: ClaudeArtifactRenderMode
  }
}

export type ClaudeArtifactPanelState = {
  recordId: string | null
  /** Null follows the newest version. */
  versionId: string | null
  /** recordId -> seq of its newest unseen `version-added`. */
  updatedRecordIds: Record<string, number>
  origin: ClaudeArtifactPanelOrigin | null
}

export type ClaudeArtifactPanelSlice = {
  claudeArtifactPanel: ClaudeArtifactPanelState
  openClaudeArtifactPanel: (
    recordId: string,
    versionId?: string | null,
    origin?: ClaudeArtifactPanelOrigin | null
  ) => void
  closeClaudeArtifactPanel: () => void
  selectClaudeArtifactVersion: (versionId: string | null) => void
  applyClaudeArtifactChanges: (page: ClaudeArtifactChangesPage) => void
}

export const CLOSED_CLAUDE_ARTIFACT_PANEL: ClaudeArtifactPanelState = {
  recordId: null,
  versionId: null,
  updatedRecordIds: {},
  origin: null
}

function withoutMark(marks: Record<string, number>, recordId: string): Record<string, number> {
  if (!(recordId in marks)) {
    return marks
  }
  const { [recordId]: _seen, ...rest } = marks
  return rest
}

export function createClaudeArtifactPanelSlice(
  set: UISliceSet,
  get: UISliceGet
): ClaudeArtifactPanelSlice {
  const update = (next: ClaudeArtifactPanelState): void => {
    if (next !== get().claudeArtifactPanel) {
      set({ claudeArtifactPanel: next })
    }
  }
  return {
    claudeArtifactPanel: CLOSED_CLAUDE_ARTIFACT_PANEL,
    openClaudeArtifactPanel: (recordId, versionId = null, origin = null) => {
      const panel = get().claudeArtifactPanel
      update({
        recordId,
        versionId,
        origin,
        updatedRecordIds: withoutMark(panel.updatedRecordIds, recordId)
      })
    },
    closeClaudeArtifactPanel: () => {
      const panel = get().claudeArtifactPanel
      if (panel.recordId === null) {
        return
      }
      // What changed while it was open has been seen.
      update({
        ...CLOSED_CLAUDE_ARTIFACT_PANEL,
        updatedRecordIds: withoutMark(panel.updatedRecordIds, panel.recordId)
      })
    },
    selectClaudeArtifactVersion: (versionId) => {
      const panel = get().claudeArtifactPanel
      if (panel.versionId !== versionId) {
        update({ ...panel, versionId })
      }
    },
    applyClaudeArtifactChanges: (page) => {
      const panel = get().claudeArtifactPanel
      let marks = panel.updatedRecordIds
      for (const change of page.changes) {
        if (change.kind === 'version-added') {
          if (marks[change.recordId] !== change.seq) {
            marks = { ...marks, [change.recordId]: change.seq }
          }
        } else if (change.kind === 'deleted') {
          marks = withoutMark(marks, change.recordId)
        }
      }
      // An open record with no pinned version already follows the newest one.
      if (marks !== panel.updatedRecordIds) {
        update({ ...panel, updatedRecordIds: marks })
      }
    }
  }
}
