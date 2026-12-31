/** Journal durably before mutation so interrupted deploys can finish or recover. Release the fence only once the host is provably settled on one slot. */
import {
  describeTopodLaunchCheck,
  leftoverFilesAdvice,
  TopodLaunchBlockedError
} from './topod-launch-blocked'
import { topodRemoteBaseDir } from '../install/topod-remote-windows-node'
import { randomUUID } from 'node:crypto'
import type { TopodDeployOptions, TopodDeployResult } from '../install/topod-remote-deploy'
import { withActivatedVersion } from './topod-activation-record'
import {
  readTopodActivationRecord,
  writeTopodActivationRecord
} from './topod-activation-record-store'
import { launchAndJudgeTopodSlot } from './topod-candidate-launch-verdict'
import { refuseIncompleteRecount } from './topod-update-plan'
import {
  asksCandidateForLiveDaemons,
  awaitsCandidateDaemonProbe,
  censusForLockedRecord,
  countedLockedRecord,
  topodUpdatePlanner,
  type TopodUpdatePlan
} from './topod-activation-census'
import { runFencedStop } from './topod-fenced-stop'
import { readRemoteTopodManagedStopTarget } from '../lifecycle/topod-managed-remote-stop'
import { TOPOD_UPDATE_CHATS_UNCOUNTED_CODE } from '#shared/remote-runtime/topod-lifecycle/topod-managed-runtime'
import { TOPOD_LOG_FILENAME } from '../install/topod-remote-host-support'
import {
  TOPOD_SNAPSHOT_SPACE_INSUFFICIENT_CODE,
  topodSnapshotRoomRefusal
} from '../host-state/topod-snapshot-room'
import { topodSnapshotDirName } from '../host-state/topod-state-snapshot'
import { captureTopodActivationSnapshot } from './topod-activation-snapshot-capture'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { computeLocalTopodBuildHash } from '../install/topod-local-build-hash'
import { preflightTopodCandidate } from './topod-candidate-preflight'
import { asQuotedError } from './topod-quoted-error'
import type { TopodActivationLockControl } from './topod-activation-lock'
import type { TopodActivateTransaction } from './topod-activation-transaction'
import {
  createTopodActivationTransaction,
  withTopodActivationCandidateReady,
  withTopodActivationStopRequest,
  withTopodActivationIncumbentStopped,
  withTopodActivationSnapshot
} from './topod-activation-transaction-transitions'
import { writeTopodActivationTransaction } from './topod-activation-transaction-store'
import { execTopodRemoteOr, withoutAbortSignal } from '../install/topod-remote-runtime-control'
import {
  initialTopodActivationAdmissionCommand,
  parseInitialTopodActivationAdmission
} from './topod-initial-activation-admission'
import { topodSlotDir, type TopodSlotIdentity } from './topod-recovery-slot'
import {
  resolveTransactionIncumbent,
  restartAfterSnapshotFailure,
  restoreAfterRejectedCandidate,
  stopTransactionIncumbent
} from './topod-transaction-incumbent'
import { clearTopodFailedStarts, noteTopodFailedStart } from './topod-failed-starts'
import { withTopodLogTail } from '../install/topod-remote-log-tail'
import { heldDataRootOwnerFromTopodLog } from '#shared/remote-runtime/topod-lifecycle/topod-startup-failure'
import { topodCandidateLaunchFailureCode } from '../../topod/diagnostics/topod-host-unavailable'
import { errorMessage } from '#shared/errors/error-message'

type Outcome = Extract<TopodDeployResult, { outcome: 'installed-not-activated' }>

export const TOPOD_ACTIVATION_POLICY_REFUSED_CODE = 'topod_activation_policy_refused'

export async function activateInstalledTopod(
  options: TopodDeployOptions & { localTopodDir: string },
  fullVersion: string,
  remoteDir: string,
  lock: TopodActivationLockControl
): Promise<TopodDeployResult> {
  const now = options.now ?? ((): Date => new Date())
  const notActivated = (
    code: string,
    reason: string,
    extra: Omit<Outcome, 'outcome' | 'fullVersion' | 'code' | 'reason'> = {}
  ): Outcome => ({ outcome: 'installed-not-activated', fullVersion, code, reason, ...extra })
  const deferred = (defer: Extract<TopodUpdatePlan, { action: 'defer' }>): Outcome =>
    notActivated(defer.code, defer.reason, {
      ...(defer.firstBlockingChatTitle
        ? { firstBlockingChatTitle: defer.firstBlockingChatTitle }
        : {}),
      ...(defer.forceable ? { forceable: true as const } : {}),
      ...(defer.liveTerminals !== undefined ? { liveTerminals: defer.liveTerminals } : {})
    })
  const record = await readTopodActivationRecord(options)
  const planFor = topodUpdatePlanner(record, fullVersion, options.force)
  const census = censusForLockedRecord(options, record)
  let plan = planFor(census)
  if (plan.action === 'noop') {
    return { outcome: 'already-active', fullVersion }
  }
  const refusal = options.admitRecord?.(record, fullVersion)
  if (refusal) {
    return notActivated(TOPOD_ACTIVATION_POLICY_REFUSED_CODE, refusal)
  }
  // Read the candidate's identity before any stop: a bundle without the Node launcher
  // (e.g. a standalone Bun build) must refuse here, while the incumbent still serves.
  let candidateBuildHash: string
  try {
    candidateBuildHash = computeLocalTopodBuildHash(options.localTopodDir)
  } catch (error) {
    return notActivated(
      'topod_candidate_identity_unreadable',
      `The ${fullVersion} bundle at ${options.localTopodDir} has no readable launcher to prove ` +
        `which build a launch serves: ${errorMessage(error)} Nothing was stopped.`,
      { startCheckFailed: true }
    )
  }
  const asksCandidate = asksCandidateForLiveDaemons(census, options.force)
  if (plan.action === 'defer' && !awaitsCandidateDaemonProbe(census, plan, asksCandidate)) {
    return deferred(plan)
  }
  const preflight = await preflightTopodCandidate(
    { ...options, remoteInstallDir: remoteDir, fullVersion },
    asksCandidate
  )
  if ('failure' in preflight) {
    return notActivated(preflight.code, preflight.failure, {
      startCheckFailed: true,
      ...asQuotedError(preflight.quotedError)
    })
  }
  const { hostDaemonProtocols } = preflight
  plan = planFor(census, hostDaemonProtocols)
  if (plan.action === 'defer') {
    return deferred(plan)
  }

  // Proven not running and unstartable (#52171): it is never relaunched here, so its hash is not needed.
  let leaveStopped = census.incumbentStopped === true
  let incumbent: TopodSlotIdentity | null = null
  if (record.active) {
    const resolved = await resolveTransactionIncumbent(options, record.active, leaveStopped)
    if ('unverified' in resolved) {
      return notActivated(
        'topod_incumbent_identity_unverifiable',
        `The active topod ${record.active} build identity could not be verified before ` +
          `stopping it: ${resolved.unverified} Nothing was stopped.`
      )
    }
    incumbent = resolved
  } else {
    const admission = parseInitialTopodActivationAdmission(
      await execTopodRemoteOr(
        options,
        initialTopodActivationAdmissionCommand(
          options.host,
          options.userDataDir,
          remoteDir,
          options.nodePath
        )
      )
    )
    if (admission.decision === 'defer') {
      return notActivated(admission.code, admission.reason)
    }
  }

  // Scan snapshot room before recount so slow scans cannot outdate stop admission.
  const roomless = await topodSnapshotRoomRefusal(options, record, fullVersion)
  if (roomless) {
    return notActivated(TOPOD_SNAPSHOT_SPACE_INSUFFICIENT_CODE, roomless)
  }

  const startedAt = now()
  let transaction: TopodActivateTransaction = createTopodActivationTransaction({
    transactionId: randomUUID(),
    candidateVersion: fullVersion,
    appVersion: options.appVersion,
    recordBefore: record,
    snapshotDirName: topodSnapshotDirName(fullVersion, startedAt.getTime()),
    now: startedAt
  })
  const beginMutating = (): void => {
    lock.retainOnError()
    // After mutation starts, cancellation would strand a stopped host; finish or roll back.
    options = withoutAbortSignal(options)
  }
  if (incumbent) {
    const target =
      census.updateBlockingChats === 0
        ? await readRemoteTopodManagedStopTarget(options, incumbent.version)
        : null
    if (target?.state === 'refused') {
      return notActivated(target.code, target.reason)
    }
    if (target && !target.fencedManagedStop) {
      return notActivated(
        TOPOD_UPDATE_CHATS_UNCOUNTED_CODE,
        'This server cannot protect chats through shutdown. Try again when the host is idle.'
      )
    }
    // Recount immediately before stop; the initial census may predate a long upload.
    const fenced = await runFencedStop({
      admissionFenceId: target ? transaction.transactionId : undefined,
      recountCensus: (admissionFenceId) =>
        countedLockedRecord(options, record)
          ? options.recountCensus(admissionFenceId)
          : Promise.reject(new Error('not the incumbent this update counted')),
      releaseIncumbentAdmission: options.releaseIncumbentAdmission,
      now: () => now().getTime(),
      refuse: (recounted) => {
        const plan =
          refuseIncompleteRecount(census, recounted) ?? planFor(recounted, hostDaemonProtocols)
        return plan.action === 'defer' ? deferred(plan) : null
      },
      prepare: (admissionDeadline) => {
        if (target && admissionDeadline !== undefined) {
          lock.retainOnError()
          transaction = withTopodActivationStopRequest(
            transaction,
            target.context,
            admissionDeadline
          )
        }
        return writeTopodActivationTransaction(options, transaction)
      },
      stale: () =>
        notActivated(
          'topod_update_terminal_census_unavailable',
          'The terminal count went stale before the current server could be stopped, so nothing ' +
            'was stopped. Topo will try the update again.'
        ),
      stop: (stillFenced) => {
        beginMutating()
        // A stop that signalled a live process proves the incumbent was serving after all.
        return stopTransactionIncumbent(
          options,
          incumbent,
          lock,
          () => {
            leaveStopped = false
          },
          remoteDir,
          transaction.stopRequest ? { request: transaction.stopRequest, stillFenced } : undefined
        )
      },
      stopMayHaveBeenSent: (unstopped) => unstopped === null || unstopped.stopMayBeUnderway
    })
    if ('refused' in fenced) {
      return fenced.refused
    }
    if (fenced.stopped) {
      return notActivated(
        'topod_outgoing_stop_incomplete',
        `${fenced.stopped.reason} No snapshot was taken and the candidate was not started. Topo ` +
          'requires matching runtime readiness before signaling an incumbent and confirmed exit ' +
          'before snapshotting.'
      )
    }
  } else {
    await writeTopodActivationTransaction(options, transaction)
    beginMutating()
  }
  transaction = withTopodActivationIncumbentStopped(transaction, now())
  await writeTopodActivationTransaction(options, transaction)

  const captured = await captureTopodActivationSnapshot(options, transaction, record)
  if (captured.state === 'failed') {
    const { reason } = captured
    const restarted = incumbent
      ? ` The incumbent was stopped before snapshotting; ${await restartAfterSnapshotFailure(options, incumbent, lock, leaveStopped)}`
      : ''
    throw new Error(
      `Could not snapshot ${options.userDataDir} before activating ${fullVersion}` +
        `${reason ? `: ${reason}` : ''}. Topo's persisted state carries no schema version, so ` +
        'without a snapshot a rollback has no way back. Refusing to activate. Fix what stops ' +
        `the copy (often a full disk or quota on ${topodRemoteBaseDir(options.host, options.remoteHome)}), ` +
        `then reconnect.${restarted}`
    )
  }
  const { snapshot } = captured
  transaction = withTopodActivationSnapshot(transaction, captured.state, now())
  await writeTopodActivationTransaction(options, transaction)

  const { verdict, launchError, launchOwnership, launchSpawnedPid } = await launchAndJudgeTopodSlot(
    options,
    {
      remoteInstallDir: remoteDir,
      fullVersion,
      buildHash: candidateBuildHash
    }
  )
  if (verdict.decision === 'reject') {
    const [code, reason] =
      launchError === undefined
        ? [verdict.code, verdict.reason]
        : [
            topodCandidateLaunchFailureCode(launchError),
            // A guard refusal says which check refused; its connect-again advice is for launches.
            launchError instanceof TopodLaunchBlockedError
              ? `The candidate did not start because ${describeTopodLaunchCheck(launchError.reason)} (launch check ${launchError.reason}).`
              : `The candidate failed while starting: ${errorMessage(launchError)}`
          ]
    // Last on its line: it ends with a command to copy.
    const cleanUp =
      launchError instanceof TopodLaunchBlockedError && !incumbent && !launchError.retry
        ? leftoverFilesAdvice(launchError.reason, launchError, options.host.os)
        : ''
    let incumbentServing = false
    const restored = await restoreAfterRejectedCandidate(options, lock, {
      launchedDir: topodSlotDir(options, transaction.candidateVersion),
      launchedVersion: transaction.candidateVersion,
      transactionStartedAt: transaction.startedAt,
      incumbent,
      restoreState: transaction.snapshot,
      leaveIncumbentStopped: leaveStopped,
      launchOwnership,
      launchSpawnedPid,
      onIncumbentServing: () => {
        incumbentServing = true
      }
    })
    const located =
      `${reason} Candidate stderr is at ` +
      `${joinRemotePath(options.host, remoteDir, TOPOD_LOG_FILENAME)}. ${restored}${cleanUp}`
    const explained = await withTopodLogTail(options, remoteDir, located)
    if (
      incumbentServing &&
      launchError === undefined &&
      verdict.code !== 'topod_activation_build_mismatch' &&
      !heldDataRootOwnerFromTopodLog(explained)
    ) {
      await noteTopodFailedStart(options, {
        transactionId: transaction.transactionId,
        build: fullVersion,
        reason: verdict.reason
      })
    }
    return notActivated(code, explained, {
      startCheckFailed: true,
      // The server's own last words stay in view.
      ...(explained === located ? asQuotedError(launchError) : {}),
      ...(launchError instanceof TopodLaunchBlockedError && !incumbent
        ? { launchBlocked: launchError }
        : {})
    })
  }

  const recordAfter = withActivatedVersion(record, fullVersion, snapshot, now(), options.appVersion)
  transaction = withTopodActivationCandidateReady(transaction, recordAfter, now())
  await writeTopodActivationTransaction(options, transaction)
  await writeTopodActivationRecord(options, recordAfter)
  await clearTopodFailedStarts(options)
  return { outcome: 'installed-and-activated', fullVersion, verdict }
}
