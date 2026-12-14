import { join } from 'node:path'
import { ensureActiveTopoProfile, readProfileIndex } from '../../topo-profiles/profile-index-store'
import { getTopoProfileIndexPath } from '../../topo-profiles/profile-storage-paths'
import { ClaudeArtifactCapture } from './claude-artifact-capture'
import { setClaudeArtifactCaptureTarget } from './claude-artifact-capture-entry'
import { ClaudeArtifactCaptureQueue } from './claude-artifact-capture-queue'
import { ClaudeArtifactCatalog } from './claude-artifact-catalog'
import { ClaudeArtifactIndexStore } from './claude-artifact-index-store'
import {
  ClaudeArtifactStoreClient,
  resolveClaudeArtifactStoreUrl
} from './claude-artifact-store-client'

/** Builds this host's Claude artifact catalog and starts capturing Claude's publishes. */
export function installClaudeArtifactServices(options: {
  userDataPath: string
  resolveRelayToken: () => string | null | Promise<string | null>
}): ClaudeArtifactCatalog {
  const { userDataPath } = options
  const resolveProfileId = (): string =>
    readProfileIndex(getTopoProfileIndexPath(userDataPath))?.activeProfileId ??
    ensureActiveTopoProfile(userDataPath).profile.id
  const storeUrl = resolveClaudeArtifactStoreUrl()
  const client = new ClaudeArtifactStoreClient({
    resolveUrl: () => storeUrl,
    resolveToken: options.resolveRelayToken
  })
  const index = new ClaudeArtifactIndexStore({ userDataPath })
  let capture: ClaudeArtifactCapture | null = null
  const queue = new ClaudeArtifactCaptureQueue({
    directory: join(userDataPath, 'claude-artifacts'),
    client,
    onSnapshot: (job, snapshot) => {
      capture?.applySnapshot(job, snapshot).catch((error: unknown) => {
        console.warn('[claude-artifacts] snapshot update failed', error)
      })
    }
  })
  capture = new ClaudeArtifactCapture({ index, queue, resolveProfileId })
  queue.start().catch((error: unknown) => {
    console.warn('[claude-artifacts] upload queue failed to start', error)
  })
  setClaudeArtifactCaptureTarget(capture)
  return new ClaudeArtifactCatalog({ index, client, queue, resolveProfileId })
}
