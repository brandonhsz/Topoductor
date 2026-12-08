import {
  CLAUDE_ARTIFACT_MAX_VERSIONS,
  type ClaudeArtifactOrigin,
  type ClaudeArtifactPublishEvent,
  type ClaudeArtifactRecord,
  type ClaudeArtifactSnapshot,
  type ClaudeArtifactVersion
} from './claude-artifacts'

export function mergeClaudeArtifactVersion(
  record: ClaudeArtifactRecord | null,
  event: ClaudeArtifactPublishEvent,
  origin: ClaudeArtifactOrigin,
  snapshot: ClaudeArtifactSnapshot,
  now: Date
): { record: ClaudeArtifactRecord; dropped: readonly string[] } {
  const stamp = now.toISOString()
  const previous = record?.versions ?? []
  const versionId = event.versionId ?? `seq-${previous.length + 1}`
  if (record && previous.some((version) => version.versionId === versionId)) {
    return { record, dropped: [] }
  }
  const version: ClaudeArtifactVersion = {
    versionId,
    versionNumber: event.versionNumber,
    publishedAt: stamp,
    snapshot
  }
  const all = [version, ...previous]
  const kept = all.slice(0, CLAUDE_ARTIFACT_MAX_VERSIONS)
  const dropped = all
    .slice(CLAUDE_ARTIFACT_MAX_VERSIONS)
    .map((old) => old.versionId)
    .toReversed()
  const viewer = record?.renderMode === 'claude-viewer' || event.renderMode === 'claude-viewer'
  return {
    record: {
      id: event.artifactKey,
      artifactUrl: record?.artifactUrl ?? event.artifactUrl,
      title: event.title ?? record?.title ?? null,
      typeUrl: event.typeUrl ?? record?.typeUrl ?? null,
      renderMode: viewer ? 'claude-viewer' : 'topo-copy',
      origin: record?.origin ?? origin,
      versions: kept,
      createdAt: record?.createdAt ?? stamp,
      updatedAt: stamp
    },
    dropped
  }
}

export function withClaudeArtifactSnapshot(
  record: ClaudeArtifactRecord,
  versionId: string,
  snapshot: ClaudeArtifactSnapshot,
  now: Date
): ClaudeArtifactRecord {
  if (!record.versions.some((version) => version.versionId === versionId)) {
    return record
  }
  return {
    ...record,
    versions: record.versions.map((version) =>
      version.versionId === versionId ? { ...version, snapshot } : version
    ),
    updatedAt: now.toISOString()
  }
}
