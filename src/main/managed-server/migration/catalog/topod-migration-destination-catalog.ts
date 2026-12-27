import type {
  TopodMigrationCatalogAbortResult,
  TopodMigrationCatalogReference,
  TopodMigrationCatalogReferenceAbortResult,
  TopodMigrationCatalogState,
  TopodMigrationManifest
} from '#shared/topod-migration/topod-migration-manifest'
import type {
  TopodMigrationSnapshotChunkRequest,
  TopodMigrationSnapshotChunkResult
} from '#shared/topod-migration/topod-migration-scrollback'
import type {
  TopodMigrationBlobChunkRequest,
  TopodMigrationBlobChunkResult
} from '#shared/topod-migration/topod-migration-blob-transfer'

export type TopodMigrationDestinationCatalog = {
  readState: (manifest: TopodMigrationManifest) => Promise<TopodMigrationCatalogState>
  stage: (manifest: TopodMigrationManifest) => Promise<TopodMigrationCatalogState>
  commit: (manifest: TopodMigrationManifest) => Promise<TopodMigrationCatalogState>
  abort: (manifest: TopodMigrationManifest) => Promise<TopodMigrationCatalogAbortResult>
  /** Use identity-only abort when the journal's full manifest cannot fit a request. */
  abortByReference: (
    manifest: TopodMigrationCatalogReference
  ) => Promise<TopodMigrationCatalogReferenceAbortResult>
  stageChunk: (
    request: TopodMigrationSnapshotChunkRequest
  ) => Promise<TopodMigrationSnapshotChunkResult>
  /** Read fresh before blobs are sent: each blob kind needs its own capability. */
  readCapabilities: () => Promise<readonly string[]>
  stageBlobChunk: (
    request: TopodMigrationBlobChunkRequest
  ) => Promise<TopodMigrationBlobChunkResult>
}
