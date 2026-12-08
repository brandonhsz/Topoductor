import type { ClaudeArtifactCaptureQueue } from './claude-artifact-capture-queue'

/** Stops pending uploads of removed records and deletes the copies Topo stored for them. */
export function deleteClaudeArtifactCopies(
  queue: Pick<ClaudeArtifactCaptureQueue, 'enqueueDelete' | 'cancelArtifact'>,
  records: readonly { id: string; renderMode: string }[]
): void {
  for (const record of records) {
    queue.cancelArtifact(record.id)
    if (record.renderMode === 'topo-copy') {
      queue.enqueueDelete(record.id, null)
    }
  }
}
