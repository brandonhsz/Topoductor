import { TOPOD_MIGRATION_BLOB_KIND_CONTRACTS } from '../../../../shared/topod-migration/topod-migration-blob-transfer'
import type { TopodMigrationManifest } from '../../../../shared/topod-migration/topod-migration-manifest'
import type { PersistedState } from '../../../../shared/topo-profiles/persisted-state-types'
import { resolveTerminalWorkspacePath } from '../../../../shared/shell/launch/terminal-startup-cwd'
import { parsePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import { getDaemonHistoryDir } from '../../../daemon/launch/daemon-launch-paths'
import { getHistoryRoot } from '../../../pty/history/terminal-history-paths'
import type { StoreRuntimeState } from '../../loading-store/store-runtime-state'
import type { TopodCommitDurability } from '../catalog-commit/topod-commit-durability'
import { findTopodMigrationImportReceipt } from '../catalog-commit/topod-catalog-receipt-ledger'
import {
  installTopodMigrationReceivedBlobs,
  installTopodMigrationReceivedTerminalHistory,
  type TopodMigrationBlobInstall
} from './topod-migration-blob-installers'
import { listTopodMigrationReceivedBlobNames } from './topod-migration-blob-staging'
import {
  topodMigrationStagingKey,
  type TopodMigrationRequestIdentity
} from './topod-migration-staged-file'

type TopodMigrationBlobInstallRuntime = Pick<
  StoreRuntimeState,
  'state' | 'topodMigrationBlobRoot' | 'topodTerminalRestoreHints' | 'paneShellPath'
>

type ClockOptions = { now?: () => Date }
type InstallOptions = ClockOptions & {
  /** Defer history installation while shells run in its worktree. */
  worktreeHasLiveShells?: (worktreeId: string) => boolean
}

export class TopodMigrationBlobInstallPersistence {
  /** One terminal-history install at a time, so two never race on a blob; it never rejects. */
  private terminalHistoryInstalls: Promise<void> = Promise.resolve()

  /** Worktrees whose shell history waits until their shells end. */
  private readonly deferredShellHistoryWorktreeIds = new Set<string>()

  /** Migrations queued but not started: a repeated trigger (state polls) adds no second install. */
  private readonly queuedTerminalHistory = new Set<string>()

  constructor(
    private readonly runtime: TopodMigrationBlobInstallRuntime,
    private readonly commits: TopodCommitDurability
  ) {}

  /** Settles once every terminal-history install queued so far has finished or failed. */
  whenTopodMigrationTerminalHistoryInstalled(): Promise<void> {
    return this.terminalHistoryInstalls
  }

  /** Wait for durable commit or a restart could lose both the catalog and its consumed blobs. */
  installTopodMigrationReceivedBlobs(
    manifest: TopodMigrationManifest,
    options: InstallOptions = {}
  ): void {
    const receipt = findTopodMigrationImportReceipt(this.runtime.state, manifest)
    if (receipt?.manifestSha256 !== manifest.manifestSha256) {
      return
    }
    this.installCommitted(manifest, options)
  }

  /** Recover interrupted installs; disk-loaded receipts already prove durability. */
  installPendingTopodMigrationReceivedBlobs(options: InstallOptions = {}): void {
    const { runtime } = this
    for (const receipt of [
      ...(runtime.state.topodMigrationImportReceipts ?? []),
      ...(runtime.state.topodMigrationEvictedReceipts ?? [])
    ]) {
      try {
        this.installCommitted(receipt, options)
      } catch (error) {
        console.error(
          `[topod-migration] installing received blobs for ${receipt.migrationId} failed:`,
          error
        )
      }
    }
  }

  /** Only the runtime installs pending shell history. */
  hasPendingTopodMigrationShellHistory(): boolean {
    const { runtime } = this
    return [
      ...(runtime.state.topodMigrationImportReceipts ?? []),
      ...(runtime.state.topodMigrationEvictedReceipts ?? [])
    ].some((receipt) =>
      listTopodMigrationReceivedBlobNames(
        runtime.topodMigrationBlobRoot,
        receipt,
        'shell-history'
      ).some((key) => TOPOD_MIGRATION_BLOB_KIND_CONTRACTS['shell-history'].key.test(key))
    )
  }

  installDeferredTopodMigrationShellHistory(
    worktreeId: string,
    options: InstallOptions = {}
  ): void {
    if (this.deferredShellHistoryWorktreeIds.has(worktreeId)) {
      this.installPendingTopodMigrationReceivedBlobs(options)
    }
  }

  /** Read without consuming. */
  peekTopodMigrationTerminalRestoreHint(
    paneKey: string,
    worktreeId: string,
    options: ClockOptions = {}
  ): string | null {
    return this.runtime.topodTerminalRestoreHints.peek(paneKey, worktreeId, clock(options))
  }

  /** Consume after spawn, even if it used a different cwd. */
  consumeTopodMigrationTerminalRestoreHint(paneKey: string, options: ClockOptions = {}): void {
    this.runtime.topodTerminalRestoreHints.consume(paneKey, clock(options))
  }

  private installCommitted(
    migration: TopodMigrationRequestIdentity,
    options: InstallOptions
  ): void {
    if (!this.commits.confirmDurable(migration)) {
      return
    }
    const install = this.blobInstall(migration, options)
    this.queueTerminalHistoryInstall(install)
    installTopodMigrationReceivedBlobs(install)
  }

  private queueTerminalHistoryInstall(install: TopodMigrationBlobInstall): void {
    const key = topodMigrationStagingKey(install.migration)
    if (this.queuedTerminalHistory.has(key)) {
      return
    }
    this.queuedTerminalHistory.add(key)
    this.terminalHistoryInstalls = this.terminalHistoryInstalls.then(async () => {
      this.queuedTerminalHistory.delete(key)
      try {
        await installTopodMigrationReceivedTerminalHistory(install)
      } catch (error) {
        console.error(
          `[topod-migration] installing terminal history for ${install.migration.migrationId} failed:`,
          error
        )
      }
    })
  }

  private blobInstall(
    migration: TopodMigrationRequestIdentity,
    options: InstallOptions
  ): TopodMigrationBlobInstall {
    const { runtime } = this
    return {
      migration,
      root: runtime.topodMigrationBlobRoot,
      terminalRestoreHints: runtime.topodTerminalRestoreHints,
      shellHistoryRoot: getHistoryRoot(),
      terminalHistoryRoot: getDaemonHistoryDir(),
      paneShellPath: () => runtime.paneShellPath(runtime.state.settings?.terminalDefaultShell),
      worktreeHasLiveShells: options.worktreeHasLiveShells,
      deferredShellHistoryWorktreeIds: this.deferredShellHistoryWorktreeIds,
      paneWorktreeId: (paneKey) => findPaneWorktreeId(runtime.state, paneKey),
      workspacePath: (worktreeId) => findWorkspacePath(runtime.state, worktreeId),
      now: clock(options)
    }
  }
}

function clock(options: ClockOptions): number {
  return (options.now ?? (() => new Date()))().getTime()
}

// Same root a new terminal in this workspace opens at.
function findWorkspacePath(state: PersistedState, worktreeId: string): string | null {
  return resolveTerminalWorkspacePath(
    worktreeId,
    (id) => state.folderWorkspaces.find((folder) => folder.id === id)?.folderPath
  )
}

// The commit merged the moved session in with its worktree ids unchanged.
function findPaneWorktreeId(state: PersistedState, paneKey: string): string | null {
  const tabId = parsePaneKey(paneKey)?.tabId
  if (!tabId) {
    return null
  }
  const sessions = [state.workspaceSession, ...Object.values(state.workspaceSessionsByHostId ?? {})]
  for (const session of sessions) {
    for (const [worktreeId, tabs] of Object.entries(session?.tabsByWorktree ?? {})) {
      if (tabs.some((tab) => tab.id === tabId)) {
        return worktreeId
      }
    }
  }
  return null
}
