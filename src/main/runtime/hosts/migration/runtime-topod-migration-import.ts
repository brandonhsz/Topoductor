import type {
  TopodMigrationCatalogAbortResult,
  TopodMigrationCatalogReference,
  TopodMigrationCatalogReferenceAbortResult,
  TopodMigrationCatalogState,
  TopodMigrationManifest
} from '../../../../shared/topod-migration/topod-migration-manifest'
import type {
  TopodMigrationSnapshotChunkRequest,
  TopodMigrationSnapshotChunkResult
} from '../../../../shared/topod-migration/topod-migration-scrollback'
import type {
  TopodMigrationBlobChunkRequest,
  TopodMigrationBlobChunkResult,
  TopodMigrationBlobDescriptor
} from '../../../../shared/topod-migration/topod-migration-blob-transfer'
import type {
  TopodStayedTabsRequest,
  TopodStayedTabsImportResult
} from '../../../../shared/topod-migration/topod-stayed-tabs-import'
import {
  abortStagedTopodMigrationCatalogByReferenceDurably,
  abortStagedTopodMigrationCatalogDurably,
  commitStagedTopodMigrationCatalogDurably,
  getTopodMigrationCatalogState,
  stageTopodMigrationCatalogDurably
} from './topod-migration-catalog-import'
import type { RuntimeStore, RuntimeStoreParts } from '../../construction/runtime-store-contract'

type MigrationImport = NonNullable<RuntimeStoreParts['topodCatalogImports']>

export type RuntimeTopodMigrationImportHost = {
  getStore(): RuntimeStore | null
  requireStore(): RuntimeStore
  catalogCommitted(): void
  /** Throws for a workspace this host does not list. */
  resolveWorkspace(worktreeId: string): Promise<{ id: string }>
  tabsImported(worktreeId: string): void
  hasLiveShells(worktreeId: string): boolean
  canListProcesses(): boolean
  refreshTerminalInventory(): Promise<unknown>
}

/** Imports a workspace catalog migrated from another host, then its terminals' history. */
export class RuntimeTopodMigrationImport {
  private readonly worktreeHasLiveShells = (worktreeId: string): boolean =>
    this.host.hasLiveShells(worktreeId)

  constructor(private readonly host: RuntimeTopodMigrationImportHost) {}

  async stageCatalog(
    manifest: TopodMigrationManifest,
    options: { signal?: AbortSignal } = {}
  ): Promise<TopodMigrationCatalogState> {
    return stageTopodMigrationCatalogDurably({
      store: this.requireFlushableMigrationStore('stageTopodMigrationCatalog'),
      manifest,
      signal: options.signal
    })
  }

  async commitCatalog(
    manifest: TopodMigrationManifest,
    options: {
      signal?: AbortSignal
      expectedBlobs?: readonly TopodMigrationBlobDescriptor[]
    } = {}
  ): Promise<TopodMigrationCatalogState> {
    return commitStagedTopodMigrationCatalogDurably({
      store: this.requireFlushableMigrationStore('commitStagedTopodMigrationCatalog'),
      manifest,
      signal: options.signal,
      expectedBlobs: options.expectedBlobs,
      worktreeHasLiveShells: this.worktreeHasLiveShells,
      onDurableCommit: () => {
        this.host.catalogCommitted()
      }
    })
  }

  stageSnapshotChunk(
    request: TopodMigrationSnapshotChunkRequest
  ): TopodMigrationSnapshotChunkResult {
    // SAFETY: The virtual Store may differ from the checked Store; preserve its native failure.
    return this.requireMigrationStore('stageTopodMigrationSnapshotChunk').parts!
      .topodCatalogImports!.stageTopodMigrationSnapshotChunk!(request)
  }

  stageBlobChunk(request: TopodMigrationBlobChunkRequest): TopodMigrationBlobChunkResult {
    // SAFETY: The virtual Store may differ from the checked Store; preserve its native failure.
    return this.requireMigrationStore('stageTopodMigrationBlobChunk').parts!.topodCatalogImports!
      .stageTopodMigrationBlobChunk!(request)
  }

  async importStayedTabs(
    request: TopodStayedTabsRequest,
    options: { signal?: AbortSignal } = {}
  ): Promise<TopodStayedTabsImportResult> {
    await this.host.resolveWorkspace(request.worktreeId)
    const store = this.host.requireStore()
    const stayedTabs = store.parts?.topodStayedTabs
    if (!stayedTabs?.importStayedTabs || !store.flushPendingOrThrowAsync) {
      throw new Error('runtime_unavailable')
    }
    const result = stayedTabs.importStayedTabs(request)
    if (result.state === 'imported') {
      this.host.tabsImported(request.worktreeId)
    }
    // A repeat too: it may follow an import whose flush failed.
    await store.flushPendingOrThrowAsync({
      signal: options.signal,
      drainToStableGeneration: false
    })
    return result
  }

  async abortCatalog(
    manifest: TopodMigrationManifest,
    options: { signal?: AbortSignal } = {}
  ): Promise<TopodMigrationCatalogAbortResult> {
    return abortStagedTopodMigrationCatalogDurably({
      store: this.requireFlushableMigrationStore('abortStagedTopodMigrationCatalog'),
      manifest,
      signal: options.signal
    })
  }

  async abortCatalogByReference(
    reference: TopodMigrationCatalogReference,
    options: { signal?: AbortSignal } = {}
  ): Promise<TopodMigrationCatalogReferenceAbortResult> {
    return abortStagedTopodMigrationCatalogByReferenceDurably({
      store: this.requireFlushableMigrationStore('abortStagedTopodMigrationCatalogByReference'),
      reference,
      signal: options.signal
    })
  }

  getCatalogState(manifest: TopodMigrationManifest): TopodMigrationCatalogState {
    return getTopodMigrationCatalogState({
      store: this.requireMigrationStore('getTopodMigrationCatalogState'),
      manifest,
      worktreeHasLiveShells: this.worktreeHasLiveShells
    })
  }

  /** Install deferred migrated history after host-shell discovery; unanswered inventory retries on the next catalog query. */
  async installPendingShellHistory(): Promise<void> {
    const store = this.host.getStore()
    // Every daemon start calls this; no pending blobs must cost no inventory.
    if (
      !store?.parts?.topodBlobInstalls?.installPendingTopodMigrationReceivedBlobs ||
      !store.parts?.topodBlobInstalls?.hasPendingTopodMigrationShellHistory?.()
    ) {
      return
    }
    // Inventory first to find restart-surviving shells; real worktrees preserve their restored orchestration receipts.
    if (this.host.canListProcesses() && !(await this.host.refreshTerminalInventory())) {
      console.warn('[topod-migration] shell history waits: the terminal inventory did not answer')
      return
    }
    store.parts.topodBlobInstalls.installPendingTopodMigrationReceivedBlobs({
      worktreeHasLiveShells: this.worktreeHasLiveShells
    })
  }

  /** A worktree's last shell may just have ended, freeing its history to be installed. */
  installDeferredShellHistory(worktreeId: string): void {
    try {
      this.host
        .getStore()
        ?.parts?.topodBlobInstalls?.installDeferredTopodMigrationShellHistory?.(worktreeId, {
          worktreeHasLiveShells: this.worktreeHasLiveShells
        })
    } catch (error) {
      console.error('[topod-migration] installing deferred shell history failed:', error)
    }
  }

  // Check the captured Store, not a potentially different virtual return.
  private requireMigrationStore(method: keyof MigrationImport): RuntimeStore {
    if (typeof this.host.getStore()?.parts?.topodCatalogImports?.[method] !== 'function') {
      throw new Error('runtime_unavailable')
    }
    return this.host.requireStore()
  }

  private requireFlushableMigrationStore(method: keyof MigrationImport): RuntimeStore {
    if (typeof this.host.getStore()?.flushPendingOrThrowAsync !== 'function') {
      throw new Error('runtime_unavailable')
    }
    return this.requireMigrationStore(method)
  }
}
