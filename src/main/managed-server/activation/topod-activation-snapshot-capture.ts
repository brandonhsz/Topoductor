/** Capture runs only after the incumbent's confirmed exit: a live SQLite WAL is not a backup boundary. */
import { execTopodStateMutationOr } from '../host-state/topod-state-mutation-exec'
import { topodSnapshotsRoot } from '../host-state/topod-snapshot-room'
import {
  captureTopodStateSnapshotCommand,
  parseTopodSnapshotCapture
} from '../host-state/topod-state-snapshot'
import { topodSnapshotFailureReason } from '../host-state/topod-state-snapshot-space'
import { topodRemoteBaseDir } from '../install/topod-remote-windows-node'
import type { TopodActivationRecord, TopodStateSnapshot } from './topod-activation-record'
import type { TopodActivateTransaction } from './topod-activation-transaction'
import { topodSnapshotPath } from './topod-incumbent-recovery'
import type { TopodSlotOptions } from './topod-recovery-slot'

export type TopodActivationSnapshotCapture =
  | { state: 'captured' | 'empty'; snapshot: TopodStateSnapshot | null }
  | { state: 'failed'; reason: string | null }

export async function captureTopodActivationSnapshot(
  options: TopodSlotOptions,
  transaction: Pick<TopodActivateTransaction, 'snapshot' | 'candidateVersion' | 'startedAt'>,
  recordBefore: TopodActivationRecord
): Promise<TopodActivationSnapshotCapture> {
  const { dirName } = transaction.snapshot
  const output = await execTopodStateMutationOr(
    options,
    captureTopodStateSnapshotCommand(
      options.host,
      options.userDataDir,
      topodSnapshotPath(options, dirName),
      topodRemoteBaseDir(options.host, options.remoteHome),
      {
        snapshotsRoot: topodSnapshotsRoot(options),
        keep: [dirName, ...(recordBefore.snapshot ? [recordBefore.snapshot.dirName] : [])]
      }
    ),
    'FAILED'
  )
  const state = parseTopodSnapshotCapture(output)
  if (state === 'failed') {
    return { state, reason: topodSnapshotFailureReason(output) }
  }
  return {
    state,
    snapshot:
      state === 'captured'
        ? {
            dirName,
            takenBeforeVersion: transaction.candidateVersion,
            readableByVersion: recordBefore.active,
            takenAt: transaction.startedAt
          }
        : null
  }
}
