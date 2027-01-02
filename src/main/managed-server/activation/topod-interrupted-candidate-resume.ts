/** Resume through the original readiness gate before undoing: the candidate may already serve changed state, and stopping it could require operator consent before anything can serve again. */
import type { ServeReadiness } from '../../server/serve-readiness'
import { withActivatedVersion } from './topod-activation-record'
import { writeTopodActivationRecord } from './topod-activation-record-store'
import type { TopodActivateTransaction } from './topod-activation-transaction'
import { writeTopodActivationTransaction } from './topod-activation-transaction-store'
import { withTopodActivationCandidateReady } from './topod-activation-transaction-transitions'
import { TopodActiveReadinessError, TopodLaunchReadinessError } from './topod-active-readiness'
import { topodLivenessProvenExited } from '../install/launch/topod-remote-launch'
import {
  TOPOD_RECOVERY_CHANGED_STATE_CODE,
  type TopodManagedRefusal
} from '#shared/remote-runtime/topod-lifecycle/topod-managed-runtime'
import {
  ensureTopodSlotServing,
  topodSlotDir,
  resolveTopodSlotIdentity,
  slotLiveness,
  type TopodSlotOptions
} from './topod-recovery-slot'
import type { TopodIncumbentRecoveryOptions } from './topod-incumbent-recovery'
import { clearTopodFailedStarts } from './topod-failed-starts'
import { isTopodLaunchFailure } from './topod-launch-failure'
import { readTopodSlotProcess, waitOutInterruptedStart } from './topod-interrupted-start'
import type { TopodSlotProcess } from '../install/launch/topod-never-ready-process'
import { isWindowsRemoteHost } from '../../ssh/remote-host/ssh-remote-platform'

/** The candidate ran and did not pass its start; `process` is set while it may still run. */
export type TopodCandidateStartFailure = {
  startFailed: {
    reason: string
    process: TopodSlotProcess | null
    launchFailure?: Error
    /** False when the host named another cause, such as a data folder in use. */
    blamesBuild: boolean
  }
}

/** Under the held fence, return null (or how the candidate's start failed) for undo; a refusal leaves the host untouched for an operator. */
export async function resumeInterruptedTopodCandidate(
  options: TopodIncumbentRecoveryOptions,
  transaction: TopodActivateTransaction
): Promise<ServeReadiness | TopodManagedRefusal | TopodCandidateStartFailure | null> {
  const snapshotState = transaction.snapshot.state
  const incumbent = transaction.recordBefore.active
  if (
    transaction.phase !== 'snapshot-captured' ||
    snapshotState === 'pending' ||
    // A serving incumbent holds the port and instance lock; undo keeps it.
    (incumbent !== null &&
      !topodLivenessProvenExited(await slotLiveness(options, topodSlotDir(options, incumbent))))
  ) {
    return null
  }
  const candidate = await resolveTopodSlotIdentity(options, transaction.candidateVersion)
  const candidateLiveness = await slotLiveness(options, candidate.remoteDir)
  // Old journals lack candidate app version, so commit would drop downgrade protection; undo a possibly serving candidate only with consent.
  if (transaction.candidateAppVersion === undefined) {
    if (topodLivenessProvenExited(candidateLiveness) || options.acceptChangedState) {
      return null
    }
    if (candidateLiveness === 'UNKNOWN') {
      throw new Error(`Could not tell whether topod ${transaction.candidateVersion} is running.`)
    }
    return {
      outcome: 'refused',
      verdict: 'live',
      code: TOPOD_RECOVERY_CHANGED_STATE_CODE,
      reason:
        `An older Topo left version ${transaction.candidateVersion} running without finishing ` +
        'its update, and did not record which app started it, so it was neither committed nor ' +
        'stopped. Recover to stop it, restore the prelaunch snapshot and restart the previous ' +
        'build; what it changed is discarded.'
    }
  }
  // Undo must rule out an unprovable candidate before starting another slot.
  if (candidateLiveness === 'UNKNOWN') {
    return null
  }
  const watched =
    candidateLiveness === 'LIVE' && !isWindowsRemoteHost(options.host)
      ? await waitOutInterruptedStart(options, candidate.remoteDir, transaction.updatedAt)
      : null
  let readiness: ServeReadiness
  try {
    readiness = await ensureTopodSlotServing(options, candidate)
  } catch (error) {
    // Only candidate evidence permits undo; unanswered hosts retain the fence.
    if (error instanceof TopodActiveReadinessError && error.verdict !== 'unverifiable') {
      // Undo still follows; the failed candidate launch is a failed run all the same.
      const launchFailure = isTopodLaunchFailure(error) ? { launchFailure: error } : {}
      const blamesBuild = !(error instanceof TopodLaunchReadinessError && error.code)
      // A relaunch is a new process, which has just had its whole wait.
      const process =
        isTopodLaunchFailure(error) && !isWindowsRemoteHost(options.host)
          ? await readTopodSlotProcess(options, candidate.remoteDir)
          : watched
      return { startFailed: { reason: error.message, process, blamesBuild, ...launchFailure } }
    }
    throw error
  }
  await commitReadyTopodCandidate(options, transaction, snapshotState)
  return readiness
}

/** Under the held fence, once the candidate is proven ready. */
export async function commitReadyTopodCandidate(
  options: TopodSlotOptions,
  transaction: TopodActivateTransaction,
  snapshotState: 'captured' | 'empty'
): Promise<void> {
  const now = new Date()
  const recordAfter = withActivatedVersion(
    transaction.recordBefore,
    transaction.candidateVersion,
    snapshotState === 'captured'
      ? {
          dirName: transaction.snapshot.dirName,
          takenBeforeVersion: transaction.candidateVersion,
          readableByVersion: transaction.recordBefore.active,
          takenAt: transaction.startedAt
        }
      : null,
    now,
    transaction.candidateAppVersion ?? undefined
  )
  await writeTopodActivationTransaction(
    options,
    withTopodActivationCandidateReady(transaction, recordAfter, now)
  )
  await writeTopodActivationRecord(options, recordAfter)
  await clearTopodFailedStarts(options)
}
