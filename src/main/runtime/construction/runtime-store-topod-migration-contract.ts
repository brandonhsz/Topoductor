import type { Store } from '../../persistence/loading-store/store'

/** The store's topod migration staging, absent on stores that never migrate. */
export type RuntimeStoreTopodMigration = Partial<
  Pick<
    Store,
    | 'stageTopodMigrationCatalog'
    | 'commitStagedTopodMigrationCatalog'
    | 'stageTopodMigrationSnapshotChunk'
    | 'stageTopodMigrationBlobChunk'
    | 'abortStagedTopodMigrationCatalog'
    | 'abortStagedTopodMigrationCatalogByReference'
    | 'getTopodMigrationCatalogState'
    | 'installTopodMigrationReceivedBlobs'
    | 'installPendingTopodMigrationReceivedBlobs'
    | 'installDeferredTopodMigrationShellHistory'
    | 'hasPendingTopodMigrationShellHistory'
    | 'whenTopodMigrationTerminalHistoryInstalled'
    | 'peekTopodMigrationTerminalRestoreHint'
    | 'consumeTopodMigrationTerminalRestoreHint'
  >
>
