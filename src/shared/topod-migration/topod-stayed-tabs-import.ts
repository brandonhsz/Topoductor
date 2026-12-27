import type { WorkspaceSessionState } from '../workspace-session/workspace-session-state-types'

/** The tabs of one workspace whose folder the host could not see at the move, sent once it can. */
export type TopodStayedTabsImport = {
  migrationId: string
  /** The host's id of the workspace. */
  worktreeId: string
  session: WorkspaceSessionState
}

/** As it arrives: the host checks the rows one by one. */
export type TopodStayedTabsRequest = Omit<TopodStayedTabsImport, 'session'> & { session: unknown }

export type TopodStayedTabNotTaken = {
  /** `text`: unsaved text of a file, which only the sender keeps; `other`: a tab no host takes, as a chat. */
  kind: 'file' | 'terminal' | 'browser' | 'text' | 'other'
  /** The file's path on the host, or the id of the tab as sent; empty for a row that names none. */
  id: string
  /** `already-open`: the host shows this file; `has-own-tabs`: only files are added to such a workspace. */
  reason: 'already-open' | 'has-own-tabs' | 'unsaved-text' | 'unsupported' | 'invalid'
}

export type TopodStayedTabsImportResult = {
  /**
   * `already-imported`: a repeat, so tabs closed since stay closed. One that finds the workspace
   * without tabs takes the ones left out as `has-own-tabs`, and reads `imported`.
   */
  state: 'imported' | 'already-imported'
  /** Everything sent that the host left out, the same on a repeat. Absent when it can't say. */
  notTaken?: TopodStayedTabNotTaken[]
}
