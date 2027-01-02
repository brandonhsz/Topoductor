// Reconcile interrupted transactions to the recorded slot and state; retain the fence whenever ownership remains unproven.
import type { ServeReadiness } from '../../server/serve-readiness'
import {
  topodActivationTransactionRoot,
  planTopodTransactionRecovery,
  type TopodActivateTransaction,
  type TopodActivationTransaction
} from './topod-activation-transaction'
import { readTopodActivationTransaction } from './topod-activation-transaction-store'
import {
  readTopodActivationRecord,
  writeTopodActivationRecord
} from './topod-activation-record-store'
import {
  topodActivationFenceExists,
  withStaleTopodActivationRecoveryLock
} from './topod-activation-lock'
import { RemoteInstallLockBusyError } from '../install/install-lock/remote-install-lock'
import {
  dataRootOwnerAdmission,
  ensureTopodSlotServing,
  topodSlotDir,
  resolveTopodSlotIdentity
} from './topod-recovery-slot'
import { reconcileTopodDecommission } from '../lifecycle/topod-decommission-recovery'
import { recoverFencedTopodStop } from '../lifecycle/topod-decommission-stop'
import {
  recoverTopodIncumbent,
  type TopodFailedStart,
  type TopodIncumbentRecoveryOptions
} from './topod-incumbent-recovery'
import type { TopodManagedRefusal } from '#shared/remote-runtime/topod-lifecycle/topod-managed-runtime'
import type { TopodManagedStopRequest } from '#shared/remote-runtime/topod-lifecycle/topod-stop-request'
import {
  resumeInterruptedTopodCandidate,
  type TopodCandidateStartFailure
} from './topod-interrupted-candidate-resume'
import type { TopodCandidateStop } from './topod-foreground-candidate-process'
import type { TopodActivationRecord } from './topod-activation-record'
import { errorMessage } from '#shared/errors/error-message'
import { noteTopodFailedStart } from './topod-failed-starts'
import { isTopodLaunchFailure } from './topod-launch-failure'
import { asQuotedError } from './topod-quoted-error'
import { noteTopodBunFailure } from './topod-runtime-fallback-store'
import {
  clearTopodActivationFailure,
  lastTopodActivationFailure
} from './topod-activation-failure-note'
import {
  TOPOD_RECOVERY_LAUNCH_BLOCKED_CODE,
  endTopodLaunchBlockStreak,
  TopodLaunchBlockedError,
  topodLaunchBlockStreakKey,
  retryTopodLaunchBlock,
  topodLaunchBlockedReason
} from './topod-launch-blocked'

export type TopodActivationRecoveryResult =
  | { outcome: 'none' }
  | { outcome: 'pending'; code: string; reason: string }
  | {
      outcome: 'recovered'
      resolution: 'committed' | 'restored-incumbent'
      activeVersion: string | null
      readiness: ServeReadiness | null
    }
  /** A launch failure behind an unverifiable refusal still ended a run. */
  | (TopodManagedRefusal & {
      launchFailure?: Error
      /** `reason` quotes this error. */
      quotedError?: Error
      /** The slot guard's refusal, so callers' retry ladders read its verdict instead of retrying it. */
      launchBlocked?: TopodLaunchBlockedError
    })

type TopodActivationRecoveryOptions = TopodIncumbentRecoveryOptions

export const TOPOD_RECOVERY_UNVERIFIABLE_CODE = 'topod_recovery_unverifiable'

/** Both pre-fence answers, read moments ago on this connect; they only skip the same two reads. */
type TopodActivationIdlePreRead = { transactionAbsent: boolean; fenceOpen: boolean }

export async function recoverInterruptedTopodActivation(
  options: TopodActivationRecoveryOptions,
  preRead?: TopodActivationIdlePreRead
): Promise<TopodActivationRecoveryResult> {
  const result = await recoverOnce(options, preRead)
  // Only a finished recovery is a settled start. 'none' precedes every launch, so ending the streak
  // there would keep a refusal that never clears looking self-clearing forever; pending and other
  // unverifiable answers leave the host as fenced as before. A ready launch ends it on its own.
  if (result.outcome === 'recovered') {
    endTopodLaunchBlockStreak(launchBlockStreakKey(options))
  }
  return result
}

/** The same streak the relaunch's own refusals count on (launchTopodAndAwaitReadiness). */
function launchBlockStreakKey(options: TopodActivationRecoveryOptions): string {
  return topodLaunchBlockStreakKey(
    options.conn,
    topodActivationTransactionRoot(options.host, options.remoteHome)
  )
}

async function recoverOnce(
  options: TopodActivationRecoveryOptions,
  preRead?: TopodActivationIdlePreRead
): Promise<TopodActivationRecoveryResult> {
  if (preRead?.transactionAbsent && preRead.fenceOpen) {
    return { outcome: 'none' }
  }
  try {
    if (
      !(await readTopodActivationTransaction(options)) &&
      !(await topodActivationFenceExists(options))
    ) {
      return { outcome: 'none' }
    }
    return await withStaleTopodActivationRecoveryLock(options, async (lock) => {
      const transaction = await readTopodActivationTransaction(options)
      if (!transaction) {
        // Interrupted release can remove the journal before the fence; finishing release is enough.
        return { outcome: 'none' }
      }
      const result = await reconcileTopodTransaction(options, transaction)
      if (result.outcome !== 'recovered') {
        lock.retain()
      } else {
        clearTopodActivationFailure(options)
      }
      return result
    })
  } catch (error) {
    if (error instanceof RemoteInstallLockBusyError) {
      // The fence may be the one this desktop's failed run left: its cause is the real error.
      const lastFailure = lastTopodActivationFailure(options)
      const failed = lastFailure
        ? `The last activation from this desktop failed: ${lastFailure} `
        : ''
      return {
        outcome: 'pending',
        code: 'topod_recovery_transaction_still_fresh',
        reason: `The activation fence is held by a run that may still be working. ${failed}Retry after the install lock recovery window.`
      }
    }
    const blocked = topodLaunchBlockedReason(error)
    if (blocked !== null) {
      // Retried unverifiable work would hit the same refusal on every connect; surface a lasting one,
      // and a self-clearing one once it repeats, so no caller retries it silently without end.
      // The relaunch already counted its refusal; a raw one (no such path today) counts here.
      const retry =
        error instanceof TopodLaunchBlockedError
          ? error.retry
          : retryTopodLaunchBlock(launchBlockStreakKey(options), blocked, options.host.os)
      const launchBlocked = new TopodLaunchBlockedError(blocked, retry, {
        cause: error,
        context: 'recovery',
        os: options.host.os
      })
      return {
        outcome: 'refused',
        verdict: 'unverifiable',
        code: retry ? TOPOD_RECOVERY_UNVERIFIABLE_CODE : TOPOD_RECOVERY_LAUNCH_BLOCKED_CODE,
        reason: launchBlocked.message,
        launchBlocked
      }
    }
    return {
      outcome: 'refused',
      verdict: 'unverifiable',
      code: TOPOD_RECOVERY_UNVERIFIABLE_CODE,
      reason:
        `The interrupted activation could not be reconciled safely: ${errorMessage(error)} ` +
        'The host remains fenced.',
      ...asQuotedError(error),
      ...(isTopodLaunchFailure(error) ? { launchFailure: error } : {})
    }
  }
}

/** Requires a held fence; unverifiable steps throw to preserve it. */
async function reconcileTopodTransaction(
  options: TopodActivationRecoveryOptions,
  transaction: TopodActivationTransaction
): Promise<TopodActivationRecoveryResult> {
  // Whatever the journal decides next, the child of the lost supervisor must not keep the profile.
  const candidateStop =
    transaction.operation === 'activate' && transaction.candidateProcess
      ? await options.stopForegroundCandidate?.(transaction.candidateProcess)
      : undefined
  const plan = planTopodTransactionRecovery(transaction, await readTopodActivationRecord(options))
  switch (plan.action) {
    case 'refuse':
      return { outcome: 'refused', verdict: 'unverifiable', code: plan.code, reason: plan.reason }
    case 'confirm-decommissioned':
    case 'resume-stop':
    case 'keep-serving':
      return reconcileTopodDecommission(options, plan)
    case 'stabilize-committed':
      return serveCommittedSlot(options, { activeVersion: plan.activeVersion, candidateStop })
    case 'finish-commit':
      return serveCommittedSlot(options, {
        activeVersion: plan.record.active,
        unwrittenRecord: plan.record,
        candidateStop
      })
    case 'undo':
      return transaction.operation !== 'decommission' && transaction.stopRequest
        ? settleJournaledStop(options, transaction.operation, transaction.stopRequest)
        : undoTransaction(options, transaction, plan)
  }
}

/** The run ended while stopping the incumbent: settle that stop, then serve the incumbent again. */
async function settleJournaledStop(
  options: TopodActivationRecoveryOptions,
  operation: 'activate' | 'rollback',
  stopRequest: TopodManagedStopRequest
): Promise<TopodActivationRecoveryResult> {
  const stop = await recoverFencedTopodStop(options, stopRequest)
  if (stop.state === 'unsettled') {
    return {
      outcome: 'refused',
      verdict: stop.verdict,
      code:
        operation === 'rollback'
          ? 'topod_recovery_rollback_stop_unsettled'
          : 'topod_recovery_update_stop_unsettled',
      reason: stop.reason
    }
  }
  // Recovery resumes the incumbent without applying the older snapshot.
  if (options.skipIncumbentLaunch) {
    return {
      outcome: 'recovered',
      resolution: 'restored-incumbent',
      activeVersion: stopRequest.version,
      readiness: null
    }
  }
  return reconcileTopodDecommission(options, {
    action: 'keep-serving',
    version: stopRequest.version
  })
}

/** The new slot already passed its start: write its record if that is still missing, and serve it. */
async function serveCommittedSlot(
  options: TopodActivationRecoveryOptions,
  committed: {
    activeVersion: string | null
    unwrittenRecord?: TopodActivationRecord
    candidateStop: TopodCandidateStop | undefined
  }
): Promise<TopodActivationRecoveryResult> {
  const { activeVersion, unwrittenRecord, candidateStop } = committed
  if (!activeVersion) {
    throw new Error('The committed activation record has no active version.')
  }
  if (candidateStop && candidateStop !== 'exited') {
    // The undo path proves ownership when it quiesces; a committed slot must not be started on less.
    const owner = await dataRootOwnerAdmission(options, topodSlotDir(options, activeVersion))
    if (owner.decision !== 'proceed') {
      return {
        outcome: 'refused',
        verdict: 'unverifiable',
        code: owner.code,
        reason:
          `The committed server ${activeVersion} was not started: its journaled process could ` +
          `not be confirmed stopped (${candidateStop}) and the profile still has an owner. ${owner.reason}`
      }
    }
  }
  if (unwrittenRecord) {
    await writeTopodActivationRecord(options, unwrittenRecord)
  }
  return {
    outcome: 'recovered',
    resolution: 'committed',
    activeVersion,
    readiness: options.skipIncumbentLaunch
      ? null
      : await ensureTopodSlotServing(
          options,
          await resolveTopodSlotIdentity(options, activeVersion)
        )
  }
}

/** Gives a launched candidate one more chance to serve; otherwise brings the previous build back. */
async function undoTransaction(
  options: TopodActivationRecoveryOptions,
  transaction: TopodActivationTransaction,
  plan: Extract<ReturnType<typeof planTopodTransactionRecovery>, { action: 'undo' }>
): Promise<TopodActivationRecoveryResult> {
  const activation = transaction.operation === 'activate' ? transaction : null
  const resumed =
    activation && plan.launchedVersion && !options.skipIncumbentLaunch
      ? await resumeInterruptedTopodCandidate(options, activation)
      : null
  if (resumed && 'outcome' in resumed) {
    return resumed
  }
  if (activation && resumed && !('startFailed' in resumed)) {
    return {
      outcome: 'recovered',
      resolution: 'committed',
      activeVersion: activation.candidateVersion,
      readiness: resumed
    }
  }
  const startFailed = resumed && 'startFailed' in resumed ? resumed.startFailed : undefined
  const fallbackIncumbent = await options.fallbackIncumbent?.(transaction.recordBefore)
  const recovery = await recoverTopodIncumbent(options, {
    transactionStartedAt: transaction.startedAt,
    launchedVersion: plan.launchedVersion,
    incumbent:
      fallbackIncumbent ??
      (plan.activeVersion ? await resolveTopodSlotIdentity(options, plan.activeVersion) : null),
    restoreState: plan.restoreState,
    launchedFromState: plan.launchedFromState,
    candidateProcess: activation?.candidateProcess,
    failedStart:
      activation && startFailed ? failedCandidateStart(options, activation, startFailed) : undefined
  })
  if (recovery.outcome === 'refused') {
    const launchFailure = startFailed?.launchFailure
    return { ...recovery, ...(launchFailure ? { launchFailure } : {}) }
  }
  if (activation) {
    await options.onActivationUndone?.(activation)
  }
  if (plan.activeVersion && startFailed?.blamesBuild) {
    await noteTopodFailedStart(options, {
      transactionId: transaction.transactionId,
      build: plan.launchedVersion ?? '',
      reason: startFailed.reason
    })
  }
  return {
    outcome: 'recovered',
    resolution: 'restored-incumbent',
    activeVersion: fallbackIncumbent ? null : plan.activeVersion,
    readiness: recovery.readiness
  }
}

function failedCandidateStart(
  options: TopodActivationRecoveryOptions,
  activation: TopodActivateTransaction,
  { reason, process, blamesBuild }: TopodCandidateStartFailure['startFailed']
): TopodFailedStart {
  return {
    // A foreground candidate's own supervisor stops it.
    process: activation.candidateProcess ? null : process,
    onStopped: async () => {
      if (blamesBuild) {
        await noteFailedStart(options, activation.candidateVersion, reason)
      }
    }
  }
}

/** A connect that starts the same Bun build again would wait out the same failure; a Node build has no record to keep. */
async function noteFailedStart(
  options: TopodActivationRecoveryOptions,
  version: string,
  reason: string
): Promise<void> {
  const unsaved = (error: unknown): void =>
    console.warn('[topod] Could not save the host runtime choice:', error)
  // The way back to the previous build must not depend on this record.
  await noteTopodBunFailure(options, version, { kind: 'conclusive', reason }, unsaved).catch(
    unsaved
  )
}
