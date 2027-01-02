/** Finishes an update whose app went away once the new server was up: it records what already runs, and never stops or starts a server. */
import { RemoteInstallLockBusyError } from '../install/install-lock/remote-install-lock'
import { topodLivenessProvenExited } from '../install/launch/topod-remote-launch'
import {
  planTopodTransactionRecovery,
  type TopodActivationTransaction
} from './topod-activation-transaction'
import { withStaleTopodActivationRecoveryLock } from './topod-activation-lock'
import {
  readTopodActivationRecord,
  writeTopodActivationRecord
} from './topod-activation-record-store'
import { readTopodActivationTransaction } from './topod-activation-transaction-store'
import { TopodActiveReadinessError, probeActiveTopodReadiness } from './topod-active-readiness'
import { commitReadyTopodCandidate } from './topod-interrupted-candidate-resume'
import {
  topodSlotDir,
  resolveTopodSlotIdentity,
  slotLiveness,
  type TopodSlotOptions
} from './topod-recovery-slot'

/** False when nothing was finished: no update is unfinished, a live run holds the host, or finishing would take more than a record. */
export async function finishAnsweringTopodUpdate(options: TopodSlotOptions): Promise<boolean> {
  const unfinished = await readTopodActivationTransaction(options)
  if (!unfinished || !(await planFinish(options, unfinished))) {
    return false
  }
  try {
    return await withStaleTopodActivationRecoveryLock(options, async (lock) => {
      // Asked again under the lock: another desktop may have settled it, or the server may have stopped.
      const transaction = await readTopodActivationTransaction(options)
      const finish = transaction && (await planFinish(options, transaction))
      if (!finish) {
        if (transaction) {
          lock.retain()
        }
        return false
      }
      await finish()
      return true
    })
  } catch (error) {
    if (error instanceof RemoteInstallLockBusyError) {
      return false
    }
    throw error
  }
}

/** The record write that settles this update, or null unless the server it should leave running is up and ready. */
async function planFinish(
  options: TopodSlotOptions,
  transaction: TopodActivationTransaction
): Promise<(() => Promise<void>) | null> {
  // A foreground supervisor settles its own candidate.
  if (transaction.operation !== 'activate' || transaction.candidateProcess) {
    return null
  }
  const plan = planTopodTransactionRecovery(transaction, await readTopodActivationRecord(options))
  switch (plan.action) {
    case 'finish-commit':
      return (await isReady(options, plan.record.active))
        ? () => writeTopodActivationRecord(options, plan.record)
        : null
    case 'stabilize-committed':
      return (await isReady(options, plan.activeVersion)) ? async () => {} : null
    case 'undo': {
      if (transaction.stopRequest) {
        return null
      }
      if (!plan.launchedVersion) {
        return (await isReady(options, plan.activeVersion)) ? async () => {} : null
      }
      const { state } = transaction.snapshot
      // Without the app version a commit would lose the protection against downgrades.
      if (state === 'pending' || transaction.candidateAppVersion === undefined) {
        return null
      }
      const old = plan.activeVersion
      return (!old ||
        topodLivenessProvenExited(await slotLiveness(options, topodSlotDir(options, old)))) &&
        (await isReady(options, plan.launchedVersion))
        ? () => commitReadyTopodCandidate(options, transaction, state)
        : null
    }
    case 'keep-serving':
    case 'refuse':
    case 'resume-stop':
    case 'confirm-decommissioned':
      return null
  }
}

async function isReady(options: TopodSlotOptions, version: string | null): Promise<boolean> {
  if (!version) {
    return false
  }
  const { remoteDir, buildHash } = await resolveTopodSlotIdentity(options, version)
  try {
    await probeActiveTopodReadiness(
      { ...options, remoteInstallDir: remoteDir },
      { buildHash, fullVersion: version }
    )
    return true
  } catch (error) {
    if (error instanceof TopodActiveReadinessError) {
      return false
    }
    throw error
  }
}
