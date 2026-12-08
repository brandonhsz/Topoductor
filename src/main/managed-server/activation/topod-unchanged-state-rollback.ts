/** Unchanged state makes restoring the snapshot a no-op, so rollback is one atomic record write. Any doubt keeps record and snapshot. */
import { execTopodRemote } from '../install/topod-remote-runtime-control'
import { topodRemoteBaseDir } from '../install/topod-remote-windows-node'
import {
  compareTopodStateSnapshotCommand,
  topodSnapshotIsUnchanged
} from '../host-state/topod-state-snapshot'
import { TOPOD_RECOVERY_CHANGED_STATE_CODE } from '../../../shared/remote-runtime/topod-lifecycle/topod-managed-runtime'
import { errorMessage } from '../../../shared/errors/error-message'
import { withTopodActivationLock } from './topod-activation-lock'
import { withRolledBackVersion, type TopodActivationRecord } from './topod-activation-record'
import {
  readTopodActivationRecordStrict,
  writeTopodActivationRecord
} from './topod-activation-record-store'
import { readTopodActivationTransaction } from './topod-activation-transaction-store'
import {
  initialTopodActivationAdmissionCommand,
  parseInitialTopodActivationAdmission
} from './topod-initial-activation-admission'
import { topodSnapshotPath } from './topod-incumbent-recovery'
import type { TopodSlotOptions } from './topod-recovery-slot'

export type TopodUnchangedStateRollback =
  | { outcome: 'rolled-back'; record: TopodActivationRecord }
  /** `retry` marks a refusal another run or a later boot may clear by itself. */
  | { outcome: 'refused'; code: string; retry: boolean; reason: string }

export async function rollBackUnchangedTopodActivation(
  options: TopodSlotOptions,
  input: {
    /** The unusable active slot; a record that moved on is not this caller's to roll back. */
    activeVersion: string
    /** Proves the exact predecessor and names a slot dir whose runtime can run the owner probe. */
    provePredecessor: (
      record: TopodActivationRecord
    ) => Promise<{ runtimeDir: string } | { refusal: string }>
    now?: () => Date
  }
): Promise<TopodUnchangedStateRollback> {
  const refuse = (code: string, reason: string, retry = false): TopodUnchangedStateRollback => ({
    outcome: 'refused',
    code,
    retry,
    reason
  })
  try {
    return await withTopodActivationLock<TopodUnchangedStateRollback>(
      options,
      async () => {
        if (await readTopodActivationTransaction(options)) {
          return refuse(
            'topod_boot_rollback_transaction_pending',
            'An interrupted activation must be reconciled first.',
            true
          )
        }
        const record = await readTopodActivationRecordStrict(options)
        if (record.active !== input.activeVersion) {
          return refuse(
            'topod_boot_rollback_record_changed',
            'Another run changed the activation record.',
            true
          )
        }
        if (!record.snapshot) {
          return refuse(
            'topod_boot_rollback_snapshot_missing',
            'The activation record names no pre-activation snapshot.'
          )
        }
        const predecessor = await input.provePredecessor(record)
        if ('refusal' in predecessor) {
          return refuse('topod_boot_rollback_no_safe_predecessor', predecessor.refusal)
        }
        const owner = parseInitialTopodActivationAdmission(
          await execTopodRemote(
            options,
            initialTopodActivationAdmissionCommand(
              options.host,
              options.userDataDir,
              predecessor.runtimeDir,
              options.nodePath
            )
          )
        )
        if (owner.decision !== 'proceed') {
          return refuse(owner.code, owner.reason, true)
        }
        const snapshotDir = topodSnapshotPath(options, record.snapshot.dirName)
        const comparison = await execTopodRemote(
          options,
          compareTopodStateSnapshotCommand(
            options.host,
            options.userDataDir,
            snapshotDir,
            topodRemoteBaseDir(options.host, options.remoteHome)
          )
        ).catch(() => '')
        if (!topodSnapshotIsUnchanged(comparison)) {
          return refuse(
            TOPOD_RECOVERY_CHANGED_STATE_CODE,
            `Profile state changed since the snapshot at ${snapshotDir} (or the comparison ` +
              'could not be made), so the previous build was not started against it. The ' +
              'snapshot is retained.'
          )
        }
        const rolledBack = withRolledBackVersion(record, (input.now ?? (() => new Date()))())
        await writeTopodActivationRecord(options, rolledBack)
        return { outcome: 'rolled-back', record: rolledBack }
      },
      () =>
        refuse('topod_boot_rollback_fence_held', 'Another run holds the activation fence.', true)
    )
  } catch (error) {
    return refuse(
      'topod_boot_rollback_unverifiable',
      `The rollback preconditions could not be verified: ${errorMessage(error)}`
    )
  }
}
