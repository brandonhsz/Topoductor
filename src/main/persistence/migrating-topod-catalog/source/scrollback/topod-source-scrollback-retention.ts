import type { TopodMigrationManifest } from '../../../../../shared/topod-migration/topod-migration-manifest'
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import {
  readTerminalScrollbackStoredBytesSync,
  writeTerminalScrollbackSnapshotSync
} from '../../../../pty/scrollback/terminal-scrollback-snapshots'
import { deleteUnreferencedTopodMigrationScrollback } from './topod-source-scrollback-cleanup'
import {
  findSnapshotBytes,
  matchesTopodMigrationSnapshotBytes
} from './topod-source-scrollback-state'

type RetentionRuntime = Pick<
  StoreRuntimeState,
  'state' | 'terminalScrollbackSnapshotStorage' | 'migrationScrollback'
>

/** Persist signed snapshots until commit/abandonment so tab closes cannot break transfer retries. */
export function syncTopodMigrationScrollbackRetention(
  runtime: RetentionRuntime,
  pending: readonly TopodMigrationManifest[]
): void {
  const { migrationScrollback } = runtime
  for (const manifest of pending) {
    if (migrationScrollback.isRetaining(manifest.migrationId)) {
      continue
    }
    const snapshots = manifest.payload.dormantState?.terminalScrollbackSnapshots ?? []
    for (const descriptor of snapshots) {
      persistInlineSnapshot(runtime, descriptor)
    }
    migrationScrollback.retain(
      manifest.migrationId,
      snapshots.map((snapshot) => snapshot.ref)
    )
  }
  const released = migrationScrollback.releaseFinished(
    new Set(pending.map((manifest) => manifest.migrationId))
  )
  deleteUnreferencedTopodMigrationScrollback(runtime, released)
}

function persistInlineSnapshot(
  runtime: RetentionRuntime,
  descriptor: NonNullable<
    NonNullable<TopodMigrationManifest['payload']['dormantState']>['terminalScrollbackSnapshots']
  >[number]
): void {
  const storage = runtime.terminalScrollbackSnapshotStorage
  // A newer inline copy (local-only park) can supersede a file under the same ref; keep what was signed.
  const stored = readTerminalScrollbackStoredBytesSync(descriptor.ref, storage)
  if (matchesTopodMigrationSnapshotBytes(stored, descriptor)) {
    return
  }
  const bytes = findSnapshotBytes(runtime.state, descriptor, storage)
  if (bytes) {
    writeTerminalScrollbackSnapshotSync({
      tabId: descriptor.tabId,
      leafId: descriptor.leafId,
      buffer: bytes.toString('utf8'),
      storage
    })
  }
}
