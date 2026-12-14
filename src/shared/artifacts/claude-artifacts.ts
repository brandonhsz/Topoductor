// Claude Code `Artifact` tool publications that Topo shows as cards, a side panel and catalog rows.

/** Versions kept per artifact; older copies are deleted from the store. */
export const CLAUDE_ARTIFACT_MAX_VERSIONS = 20
/** Claude's own per-publish ceiling; a bigger capture is recorded as `too-large`. */
export const CLAUDE_ARTIFACT_MAX_VERSION_BYTES = 64 * 1024 * 1024
export const CLAUDE_AI_SESSION_PARTITION = 'persist:claude-ai'

/**
 * 'topo-copy': a page Topo copied to its own store, viewable without a claude.ai session.
 * 'claude-viewer': only claude.ai can draw it (typed artifacts such as Design or Slides, or a page
 * that uses claude.ai runtime capabilities), so Topo embeds claude.ai itself.
 */
export type ClaudeArtifactRenderMode = 'topo-copy' | 'claude-viewer'

export type ClaudeArtifactSurface = 'chat' | 'terminal' | 'pasted'

export type ClaudeArtifactSourceFile = {
  /** Path the artifact serves the file at, e.g. `index.html` or `project/app.css`. */
  publishedPath: string
  /** Absolute path on the host that ran the agent. */
  localPath: string
}

/** What one successful `Artifact` publish told us; produced by `parseClaudeArtifactPublish`. */
export type ClaudeArtifactPublishEvent = {
  artifactUrl: string
  artifactKey: string
  versionId: string | null
  versionNumber: number | null
  title: string | null
  /** Set when the artifact comes from an Artifact type (Design, Slides, …). */
  typeUrl: string | null
  renderMode: ClaudeArtifactRenderMode
  /** Entry page first; empty for 'claude-viewer'. */
  sourceFiles: readonly ClaudeArtifactSourceFile[]
}

export type ClaudeArtifactSnapshotMissingReason =
  | 'source-gone'
  | 'too-large'
  | 'store-unavailable'
  | 'upload-failed'

export type ClaudeArtifactSnapshot =
  | {
      status: 'captured'
      entryPath: string
      files: readonly { path: string; contentType: string; byteSize: number }[]
    }
  | { status: 'pending' }
  | { status: 'missing'; reason: ClaudeArtifactSnapshotMissingReason }
  | { status: 'not-applicable' }

export type ClaudeArtifactVersion = {
  /** Claude's version id, or `seq-<n>` when the result carried none. */
  versionId: string
  versionNumber: number | null
  publishedAt: string
  snapshot: ClaudeArtifactSnapshot
}

export type ClaudeArtifactOrigin = {
  surface: ClaudeArtifactSurface
  worktreeId: string | null
  paneKey: string | null
  agentSessionId: string | null
}

export type ClaudeArtifactRecord = {
  /** = artifactKey: the id in the claude.ai URL. */
  id: string
  artifactUrl: string
  title: string | null
  typeUrl: string | null
  renderMode: ClaudeArtifactRenderMode
  origin: ClaudeArtifactOrigin
  /** Newest first, at most CLAUDE_ARTIFACT_MAX_VERSIONS. */
  versions: readonly ClaudeArtifactVersion[]
  createdAt: string
  updatedAt: string
}

export type ClaudeArtifactView =
  | { mode: 'topo-copy'; versionId: string; contentUrl: string; expiresAt: string }
  | { mode: 'claude-viewer'; versionId: string | null; url: string; partition: string }
  | {
      mode: 'unavailable'
      versionId: string | null
      url: string
      reason: ClaudeArtifactSnapshotMissingReason | 'pending'
    }

export type ClaudeArtifactChange = {
  seq: number
  recordId: string
  kind: 'created' | 'version-added' | 'snapshot-updated' | 'deleted'
}

export type ClaudeArtifactChangesPage = {
  /** Pass back as `afterSeq`; a lower value than before means the host restarted its log. */
  seq: number
  changes: readonly ClaudeArtifactChange[]
}

export type ClaudeArtifactListPage = {
  records: readonly ClaudeArtifactRecord[]
  nextCursor?: string
}

export type ClaudeArtifactOperation<T> = { status: 'ok'; value: T } | { status: 'not-found' }
