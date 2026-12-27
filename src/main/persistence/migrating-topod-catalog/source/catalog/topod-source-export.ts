// Export copies of relay-hosted SSH state without mutating source rows.
import {
  TOPOD_MIGRATION_SCROLLBACK_CHUNK_BYTES,
  type TopodMigrationTerminalScrollbackSnapshot
} from '../../../../../shared/topod-migration/topod-migration-scrollback'
import type {
  TopodMigrationCatalogPayload,
  TopodMigrationDormantStatePayload,
  TopodMigrationManifest,
  TopodMigrationManifestSource
} from '../../../../../shared/topod-migration/topod-migration-manifest'
import { assertTopodMigrationManifestDigest } from '../../../../topod/migration/topod-migration-manifest-digest'
import type { PersistedState } from '../../../../../shared/topo-profiles/persisted-state-types'
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import {
  collectTopodMigrationUntransferredDependencyCensus,
  type TopodMigrationSourceDependencyCensus
} from '../sessions/topod-source-dependency-census'
import {
  collectTopodMigrationSourceDormantState,
  type TopodMigrationSourceDormantInspection
} from '../dormancy/topod-source-dormant-state'
import {
  type TopodMigrationScrollbackReading,
  readTopodMigrationSourceScrollbackChunk
} from '../scrollback/topod-source-scrollback-state'
import {
  createTopodMigrationDeltaView,
  type TopodMigrationDeltaView
} from './topod-source-delta-view'
import { inspectTopodSourceWorktreeMetadata } from '../worktrees/topod-source-worktree-metadata'
import { createTopodMigrationExportScope } from './topod-source-scope'
import { syncTopodMigrationScrollbackRetention } from '../scrollback/topod-source-scrollback-retention'
import { createTopodMigrationLeaveBehindView } from './topod-source-leave-behind-view'
import {
  collectTopodMigrationSourceDrafts,
  type TopodMigrationSourceDrafts
} from '../worktrees/topod-source-draft-rename'

type TopodSourceExportRuntime = Pick<
  StoreRuntimeState,
  'state' | 'terminalScrollbackSnapshotStorage' | 'migrationScrollback'
>

export class TopodSourceExportPersistence {
  constructor(private readonly runtime: TopodSourceExportRuntime) {}

  collectTopodMigrationSourceDormantState(
    source: TopodMigrationManifestSource,
    catalog: TopodMigrationCatalogPayload,
    destinationEnvironmentId?: string
  ): TopodMigrationDormantStatePayload {
    const runtime = this.runtime
    return collectTopodMigrationSourceDormantState(
      runtime.state,
      source,
      catalog,
      runtime.terminalScrollbackSnapshotStorage,
      destinationEnvironmentId
    ).payload
  }

  /** The export plus what it could not carry, for a move that must refuse rather than drop rows. */
  inspectTopodMigrationSourceDormantState(
    source: TopodMigrationManifestSource,
    catalog: TopodMigrationCatalogPayload,
    destinationEnvironmentId?: string,
    scrollback?: TopodMigrationScrollbackReading,
    /** Reads this view of the saved state instead; it must leave the state it is given as it was.
     *  Conflicts in `unfolded` still refuse, since a view that joins rows can hide them. */
    viewOf: (state: PersistedState) => { state: PersistedState; unfolded: PersistedState } = (
      state
    ) => ({ state, unfolded: state })
  ): TopodMigrationSourceDormantInspection {
    const runtime = this.runtime
    const { state: view, unfolded } = viewOf(runtime.state)
    const inspection = collectTopodMigrationSourceDormantState(
      view,
      source,
      catalog,
      runtime.terminalScrollbackSnapshotStorage,
      destinationEnvironmentId,
      scrollback
    )
    if (view !== unfolded) {
      const saved = inspectTopodSourceWorktreeMetadata(
        unfolded,
        createTopodMigrationExportScope({ source, catalog, repos: unfolded.repos })
      )
      const { blockedCounts } = inspection
      blockedCounts['worktree-metadata'] = Math.max(
        blockedCounts['worktree-metadata'],
        saved.blockedCount
      )
    }
    return inspection
  }

  collectTopodMigrationSourceDrafts(manifest: TopodMigrationManifest): TopodMigrationSourceDrafts {
    return collectTopodMigrationSourceDrafts(this.runtime.state, manifest)
  }

  createTopodMigrationDeltaView(moved: TopodMigrationManifest): TopodMigrationDeltaView {
    return createTopodMigrationDeltaView(this.runtime, moved)
  }

  /** Preview "Move anyway" without recording consent. */
  createTopodMigrationLeaveBehindView(targetId: string): TopodMigrationDeltaView {
    return createTopodMigrationLeaveBehindView(this.runtime, targetId)
  }

  inspectTopodMigrationUntransferredDependencies(
    manifest: TopodMigrationManifest
  ): TopodMigrationSourceDependencyCensus {
    const runtime = this.runtime
    return collectTopodMigrationUntransferredDependencyCensus(
      runtime.state,
      manifest,
      runtime.terminalScrollbackSnapshotStorage
    )
  }

  /** Retain unfinished migrations' snapshots even if their tabs close. */
  syncTopodMigrationScrollbackRetention(pending: readonly TopodMigrationManifest[]): void {
    syncTopodMigrationScrollbackRetention(this.runtime, pending)
  }

  /** Verify snapshot bytes against the signed manifest so changed buffers cannot be transferred. */
  readTopodMigrationSourceSnapshotChunk(
    manifest: TopodMigrationManifest,
    ref: string,
    offset: number
  ): { bytesBase64: string; totalBytes: number; eof: boolean } {
    assertTopodMigrationManifestDigest(manifest)
    const descriptor: TopodMigrationTerminalScrollbackSnapshot | undefined =
      manifest.payload.dormantState?.terminalScrollbackSnapshots?.find((entry) => entry.ref === ref)
    if (!descriptor) {
      throw new Error('topod_migration_source_snapshot_unknown')
    }
    const runtime = this.runtime
    return readTopodMigrationSourceScrollbackChunk({
      state: runtime.state,
      descriptor,
      retained: runtime.migrationScrollback.refs.has(ref),
      offset,
      length: TOPOD_MIGRATION_SCROLLBACK_CHUNK_BYTES,
      storage: runtime.terminalScrollbackSnapshotStorage
    })
  }
}
