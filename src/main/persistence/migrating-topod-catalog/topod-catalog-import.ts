import { MAX_TOPOD_MIGRATION_STAGED_CATALOGS } from '../../../shared/topod-migration/topod-migration-staged-catalog-validation'
import { TOPOD_CATALOG_COMMIT_DOMAINS } from './catalog-commit/topod-catalog-commit-domains'
import { TOPOD_MIGRATION_MANIFEST_VERSION } from '../../../shared/topod-migration/topod-migration-manifest-validation'
import type {
  TopodMigrationCatalogAbortResult,
  TopodMigrationCatalogReference,
  TopodMigrationCatalogReferenceAbortResult,
  TopodMigrationCatalogState,
  TopodMigrationImportReceipt,
  TopodMigrationManifest
} from '../../../shared/topod-migration/topod-migration-manifest'
import type {
  TopodMigrationSnapshotChunkRequest,
  TopodMigrationSnapshotChunkResult
} from '../../../shared/topod-migration/topod-migration-scrollback'
import type {
  TopodMigrationBlobChunkRequest,
  TopodMigrationBlobChunkResult,
  TopodMigrationBlobDescriptor
} from '../../../shared/topod-migration/topod-migration-blob-transfer'
import type { RepoCatalog } from '../loading-store/project-catalog/repo-catalog'
import type { TopodCommitDurability } from './catalog-commit/topod-commit-durability'
import type { StoreRuntimeState } from '../loading-store/store-runtime-state'

import type { WriteSchedulingOperations } from '../loading-store/profile-writing/write-scheduling'
import {
  applyPreparedTopodMigrationCatalog,
  assertTopodMigrationReceiptMatchesManifest,
  assertSameTopodMigrationManifest,
  prepareTopodMigrationCatalog,
  type PreparedTopodMigrationCatalog
} from './catalog-commit/topod-catalog-records'
import {
  expireTopodMigrationStages,
  findTopodMigrationImportReceipt,
  isLiveTopodMigrationStage,
  recordTopodMigrationImportReceipt
} from './catalog-commit/topod-catalog-receipt-ledger'
import {
  abortTopodMigrationSnapshots,
  assertTopodMigrationSnapshotsReady,
  commitTopodMigrationSnapshots,
  inspectTopodMigrationSnapshotUploads,
  pruneTopodMigrationSnapshotStaging,
  stageTopodMigrationSnapshotChunk
} from './terminal-history/topod-scrollback-snapshot-transfer'
import {
  abortTopodMigrationBlobs,
  assertTopodMigrationBlobSetMatches,
  assertTopodMigrationBlobsReady,
  commitTopodMigrationBlobs,
  inspectTopodMigrationBlobUploads,
  pruneTopodMigrationBlobStaging,
  stageTopodMigrationBlobChunk
} from './blob-transfer/topod-migration-blob-staging'
import { withStagedAutomationRunHistory } from './catalog-commit/topod-staged-automation-run-history'
import { assertTopodMigrationBlobContentsValid } from './blob-transfer/topod-migration-blob-installers'
import {
  abortTopodMigrationCatalogByReference,
  committedMigrations,
  stagedManifests
} from './catalog-commit/topod-catalog-reference-abort'

type TopodCatalogImportRuntime = Pick<
  StoreRuntimeState,
  'changes' | 'state' | 'terminalScrollbackSnapshotStorage' | 'topodMigrationBlobRoot'
>

// Manifests arrive parsed; the RPC boundary verified the digest over the bytes as sent.

export class TopodCatalogImportPersistence {
  constructor(
    private readonly runtime: TopodCatalogImportRuntime,
    private readonly repoCatalog: RepoCatalog,
    private readonly scheduling: WriteSchedulingOperations,
    private readonly commits: TopodCommitDurability
  ) {}

  stageTopodMigrationCatalog(
    manifest: TopodMigrationManifest,
    options: { now?: () => Date } = {}
  ): TopodMigrationCatalogState {
    const now = options.now ?? (() => new Date())
    if (expireTopodMigrationStages(this.runtime.state, now().getTime())) {
      this.scheduling.scheduleSave(['topodMigrationStagedCatalogs'])
    }
    pruneTopodMigrationSnapshotStaging(
      stagedManifests(this.runtime.state),
      this.runtime.terminalScrollbackSnapshotStorage
    )
    pruneTopodMigrationBlobStaging(
      stagedManifests(this.runtime.state),
      committedMigrations(this.runtime.state),
      this.runtime.topodMigrationBlobRoot
    )
    const current = migrationCatalogState(this.runtime, manifest)
    if (current.state === 'committed') {
      return current
    }
    prepareTopodMigrationCatalog(manifest, this.runtime.state)
    if (current.state === 'staged') {
      return current
    }
    const staged = this.runtime.state.topodMigrationStagedCatalogs ?? []
    if (staged.length >= MAX_TOPOD_MIGRATION_STAGED_CATALOGS) {
      throw new Error('topod_migration_staging_capacity_exceeded')
    }
    const stagedAt = now().toISOString()
    this.runtime.state.topodMigrationStagedCatalogs = [
      ...staged,
      {
        version: TOPOD_MIGRATION_MANIFEST_VERSION,
        manifest: structuredClone(manifest),
        stagedAt
      }
    ]
    this.scheduling.scheduleSave(['topodMigrationStagedCatalogs'])
    return stagedCatalogState(manifest, stagedAt, this.runtime)
  }

  stageTopodMigrationSnapshotChunk(
    request: TopodMigrationSnapshotChunkRequest
  ): TopodMigrationSnapshotChunkResult {
    return stageTopodMigrationSnapshotChunk({
      stagedManifest:
        stagedManifests(this.runtime.state).find(
          (manifest) => manifest.migrationId === request.migrationId
        ) ?? null,
      storage: this.runtime.terminalScrollbackSnapshotStorage,
      request
    })
  }

  stageTopodMigrationBlobChunk(
    request: TopodMigrationBlobChunkRequest
  ): TopodMigrationBlobChunkResult {
    return stageTopodMigrationBlobChunk({
      stagedManifest:
        stagedManifests(this.runtime.state).find(
          (manifest) => manifest.migrationId === request.migrationId
        ) ?? null,
      root: this.runtime.topodMigrationBlobRoot,
      request
    })
  }

  /** Omitted expectedBlobs preserves older senders' commit behavior. */
  commitStagedTopodMigrationCatalog(
    manifest: TopodMigrationManifest,
    options: { now?: () => Date; expectedBlobs?: readonly TopodMigrationBlobDescriptor[] } = {}
  ): TopodMigrationCatalogState {
    const current = migrationCatalogState(this.runtime, manifest)
    if (current.state === 'committed') {
      return current
    }
    if (current.state !== 'staged') {
      throw new Error('topod_migration_catalog_not_staged')
    }
    const blobRoot = this.runtime.topodMigrationBlobRoot
    assertTopodMigrationSnapshotsReady(manifest, this.runtime.terminalScrollbackSnapshotStorage)
    if (options.expectedBlobs) {
      assertTopodMigrationBlobSetMatches(manifest, blobRoot, options.expectedBlobs)
    }
    assertTopodMigrationBlobsReady(manifest, blobRoot)
    assertTopodMigrationBlobContentsValid(manifest, blobRoot)
    const prepared = prepareTopodMigrationCatalog(
      withStagedAutomationRunHistory(manifest, blobRoot),
      this.runtime.state
    )
    commitTopodMigrationSnapshots(manifest, this.runtime.terminalScrollbackSnapshotStorage)
    commitTopodMigrationBlobs(manifest, blobRoot)
    const receipt = this.commitPreparedCatalog(manifest, prepared, options.now)
    const generationBefore = this.runtime.changes.generation
    this.scheduling.scheduleSave(TOPOD_CATALOG_COMMIT_DOMAINS)
    this.commits.recordCommit(manifest, generationBefore)
    return committedCatalogState(receipt)
  }

  abortStagedTopodMigrationCatalog(
    manifest: TopodMigrationManifest
  ): TopodMigrationCatalogAbortResult {
    const current = migrationCatalogState(this.runtime, manifest)
    if (current.state === 'committed' || current.state === 'absent') {
      return { ...current, aborted: false }
    }
    // Staged rows are dormant and unreferenced outside this stage.
    this.runtime.state.topodMigrationStagedCatalogs = (
      this.runtime.state.topodMigrationStagedCatalogs ?? []
    ).filter((entry) => entry.manifest.migrationId !== manifest.migrationId)
    abortTopodMigrationSnapshots(manifest, this.runtime.terminalScrollbackSnapshotStorage)
    abortTopodMigrationBlobs(manifest, this.runtime.topodMigrationBlobRoot)
    this.scheduling.scheduleSave(['topodMigrationStagedCatalogs'])
    return { ...absentCatalogState(manifest), aborted: true }
  }

  /** Use the stored manifest when the source cannot send one. */
  abortStagedTopodMigrationCatalogByReference(
    reference: TopodMigrationCatalogReference
  ): TopodMigrationCatalogReferenceAbortResult {
    return abortTopodMigrationCatalogByReference(this.runtime.state, reference, (manifest) =>
      this.abortStagedTopodMigrationCatalog(manifest)
    )
  }

  getTopodMigrationCatalogState(manifest: TopodMigrationManifest): TopodMigrationCatalogState {
    return migrationCatalogState(this.runtime, manifest)
  }

  hasStagedTopodMigrationCatalog(now: number = Date.now()): boolean {
    return (this.runtime.state.topodMigrationStagedCatalogs ?? []).some((entry) =>
      isLiveTopodMigrationStage(entry.stagedAt, now)
    )
  }

  private commitPreparedCatalog(
    manifest: TopodMigrationManifest,
    prepared: PreparedTopodMigrationCatalog,
    now?: () => Date
  ): TopodMigrationImportReceipt {
    applyPreparedTopodMigrationCatalog(prepared, this.runtime.state, this.repoCatalog)
    const receipt: TopodMigrationImportReceipt = {
      version: TOPOD_MIGRATION_MANIFEST_VERSION,
      migrationId: manifest.migrationId,
      manifestSha256: manifest.manifestSha256,
      source: structuredClone(manifest.source),
      importedAt: (now ?? (() => new Date()))().toISOString(),
      repositoryIds: prepared.repositories.map((repo) => repo.id),
      projectGroupIds: prepared.projectGroups.map((group) => group.id),
      folderWorkspaceIds: prepared.folderWorkspaces.map((workspace) => workspace.id)
    }
    this.runtime.state.topodMigrationStagedCatalogs = (
      this.runtime.state.topodMigrationStagedCatalogs ?? []
    ).filter((entry) => entry.manifest.migrationId !== manifest.migrationId)
    recordTopodMigrationImportReceipt(this.runtime.state, receipt)
    return receipt
  }
}

function migrationCatalogState(
  runtime: TopodCatalogImportRuntime,
  manifest: TopodMigrationManifest
): TopodMigrationCatalogState {
  const { state } = runtime
  const receipt = findTopodMigrationImportReceipt(state, manifest)
  if (receipt) {
    assertCommittedReceipt(receipt, manifest)
    return committedCatalogState(receipt)
  }
  const staged = state.topodMigrationStagedCatalogs?.find(
    (entry) => entry.manifest.migrationId === manifest.migrationId
  )
  if (!staged) {
    return absentCatalogState(manifest)
  }
  assertSameTopodMigrationManifest(staged.manifest, manifest)
  return stagedCatalogState(manifest, staged.stagedAt, runtime)
}

// A committed receipt stays authoritative even after live rows and snapshots change.
function assertCommittedReceipt(
  receipt: TopodMigrationImportReceipt,
  manifest: TopodMigrationManifest
): void {
  if (receipt.manifestSha256 !== manifest.manifestSha256) {
    throw new Error('topod_migration_id_reused_with_different_manifest')
  }
  assertTopodMigrationReceiptMatchesManifest(receipt, manifest)
}

function absentCatalogState(manifest: TopodMigrationManifest): TopodMigrationCatalogState {
  return {
    state: 'absent',
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256
  }
}

function stagedCatalogState(
  manifest: TopodMigrationManifest,
  stagedAt: string,
  runtime: TopodCatalogImportRuntime
): TopodMigrationCatalogState {
  const snapshotUploads = inspectTopodMigrationSnapshotUploads(
    manifest,
    runtime.terminalScrollbackSnapshotStorage
  )
  // Omit absent uploads to preserve older hosts' response shape.
  const blobUploads = inspectTopodMigrationBlobUploads(manifest, runtime.topodMigrationBlobRoot)
  return {
    state: 'staged',
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256,
    stagedAt,
    ...(snapshotUploads ? { snapshotUploads } : {}),
    ...(blobUploads ? { blobUploads } : {})
  }
}

function committedCatalogState(receipt: TopodMigrationImportReceipt): TopodMigrationCatalogState {
  return {
    state: 'committed',
    migrationId: receipt.migrationId,
    manifestSha256: receipt.manifestSha256,
    receipt: structuredClone(receipt)
  }
}
