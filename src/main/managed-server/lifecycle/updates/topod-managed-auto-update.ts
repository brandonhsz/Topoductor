import {
  planManagedTopodAutoUpdate,
  type ManagedTopodAutoUpdateSkip
} from './topod-managed-update-decision'
import { TopodCrashLoopError } from '../topod-managed-crash-loop'
import { materializeTopodArtifact } from '../../../topod/artifact-slots/topod-artifact-materializer'
import {
  TopodArtifactsUnavailableError,
  TopodHostUnsupportedError
} from '../../../topod/diagnostics/topod-host-unavailable'
import { findIncompleteManagedTopodMigration } from '../topod-managed-migration-status'
import {
  TOPOD_ACTIVATION_FENCE_BUSY_CODE,
  TOPOD_ACTIVATION_RECOVERY_REQUIRED_CODE
} from '../../activation/topod-activation-fence-hold'
import { managedTopodSlot, resolveLinkedTopodContext } from '../topod-managed-runtime-context'
import { withReclaimableTopodFence } from '../topod-managed-wake'
import type { TopodSlotOptions } from '../../activation/topod-recovery-slot'
import { readTopodActivationTransaction } from '../../activation/topod-activation-transaction-store'
import { readTopodHeldBuild } from '../../activation/topod-failed-starts'
import { noteTopodLeavesBun } from '../../activation/topod-runtime-fallback-store'
import { runManagedTopodUpdate } from '../topod-runtime-maintenance'
import { installedFormOfTopod } from '../topod-bun-deploy'
import { topodForConnect } from '../topod-bun-offer'
import { withManagedTopodLifecycle } from '../topod-managed-lifecycle'
import type { TopodUpdateDeferCode } from '../../activation/topod-update-plan'
import { readLocalFullVersion } from '../../install/remote-versioned-install'
import { errorMessage } from '#shared/errors/error-message'

export type ManagedTopodAutoUpdateOutcome =
  | { outcome: 'skipped'; reason: ManagedTopodAutoUpdateSkip }
  /** This build never became ready on this host, twice. */
  | { outcome: 'skipped'; reason: 'start-failed'; detail: string }
  | { outcome: 'updated'; activeVersion: string }
  | { outcome: 'deferred'; code: string; reason: string }
  /** Candidate rejection or update failure; consult host state before assuming the incumbent serves. */
  | {
      outcome: 'failed'
      reason: string
      /** An earlier update never finished, so this one did not start. */
      interrupted?: true
      /** The host stays locked until recovery settles this update. */
      hostLocked?: true
    }

const WAITING_CODES: ReadonlySet<string> = new Set<
  TopodUpdateDeferCode | typeof TOPOD_ACTIVATION_FENCE_BUSY_CODE
>([
  TOPOD_ACTIVATION_FENCE_BUSY_CODE,
  'topod_update_terminals_running',
  'topod_update_terminal_census_unavailable',
  'topod_update_strands_live_terminals',
  'topod_update_daemon_protocol_unverifiable',
  'topod_update_ends_in_process_terminals',
  'topod_update_chats_running',
  'topod_update_legacy_chats',
  'topod_update_chats_uncounted'
])

/** Temporary deferrals retry on later connects; interrupted activations require recovery. */
export function isWaitingTopodUpdateDeferral(code: string): boolean {
  return WAITING_CODES.has(code)
}

export async function autoUpdateManagedTopodEnvironment(
  userDataPath: string,
  args: {
    environmentId: string
    appVersion: string
    /** Read under the lifecycle lock to observe prior overlapping attempts. */
    failedBefore: () => boolean
    onUpdating: () => void
  }
): Promise<ManagedTopodAutoUpdateOutcome> {
  return await withManagedTopodLifecycle(userDataPath, args.environmentId, async (managed) => {
    // Restarting during migration would race cutover staging.
    if (findIncompleteManagedTopodMigration(userDataPath, managed.environment.id)) {
      return { outcome: 'skipped', reason: 'migrating' }
    }
    const context = await resolveLinkedTopodContext(managed.environment, managed.deployment)
    const record = context.activationRecord
    const bundled = await bundledManagedTopodVersion(context.serverTarget)
    const installed = await installedFormOfTopod(context, record, bundled)
    const {
      version: candidateVersion,
      switchesRuntime,
      leavesBun
    } = await topodForConnect(context, record, bundled, installed)
    const planInput = {
      record,
      candidateVersion,
      appVersion: args.appVersion,
      failedBefore: args.failedBefore()
    }
    let plan = planManagedTopodAutoUpdate(planInput)
    const slot = managedTopodSlot(context, managed.deployment.remotePort)
    let markedByFailedStarts = false
    if (
      candidateVersion &&
      (plan.action === 'update' ? record.active !== null : plan.reason === 'rolled-back')
    ) {
      const held = await readTopodHeldBuild(slot, candidateVersion)
      // Nothing else serves a stopped host, so failed starts get one more try per launch: status probes repeat this check.
      if (record.active === null) {
        markedByFailedStarts = !planInput.failedBefore && held?.held === 'start-failed'
        plan = planManagedTopodAutoUpdate({ ...planInput, markedByFailedStarts })
      } else if (held) {
        return held.held === 'start-failed'
          ? { outcome: 'skipped', reason: 'start-failed', detail: held.reason }
          : { outcome: 'skipped', reason: 'rolled-back' }
      }
    }
    if (plan.action === 'skip') {
      return { outcome: 'skipped', reason: plan.reason }
    }
    args.onUpdating()
    let lockedSkip: ManagedTopodAutoUpdateSkip | null = null
    try {
      if (leavesBun) {
        await noteLeavesBun(slot, leavesBun)
      }
      const result = await runManagedTopodUpdate(userDataPath, managed, context, {
        ...(switchesRuntime
          ? { force: 'live-terminals' as const, assessChatRestart: true, keepRunningTurns: true }
          : {}),
        // Another desktop may activate or stop a newer build during upload; recheck under the fence.
        admitRecord: (record) => {
          const locked = planManagedTopodAutoUpdate({
            record,
            candidateVersion,
            appVersion: args.appVersion,
            failedBefore: false,
            markedByFailedStarts
          })
          if (locked.action === 'update') {
            return null
          }
          lockedSkip = locked.reason
          return `Auto-update skipped under the host fence: ${locked.reason}.`
        }
      })
      if (lockedSkip) {
        return { outcome: 'skipped', reason: lockedSkip }
      }
      if (result.outcome !== 'deferred') {
        return { outcome: 'updated', activeVersion: result.activeVersion }
      }
      return isWaitingTopodUpdateDeferral(result.code)
        ? { outcome: 'deferred', code: result.code, reason: result.reason }
        : {
            outcome: 'failed',
            reason: result.reason,
            ...(result.code === TOPOD_ACTIVATION_RECOVERY_REQUIRED_CODE
              ? { interrupted: true as const }
              : await hostLocked(slot))
          }
    } catch (error) {
      // The host already runs this build; the brake's reason shows on its server status instead.
      if (error instanceof TopodCrashLoopError) {
        return { outcome: 'skipped', reason: 'current' }
      }
      return { outcome: 'failed', reason: errorMessage(error), ...(await hostLocked(slot)) }
    }
  })
}

/** Whether a failed update left its journal, which only recovery clears. An unanswered read may hide one. */
async function hostLocked(slot: TopodSlotOptions): Promise<{ hostLocked?: true }> {
  const unfinished = await readTopodActivationTransaction(slot).catch(() => true)
  return unfinished ? { hostLocked: true } : {}
}

/** Best effort: a host that cannot save the mark must still get off Bun. */
export async function noteLeavesBun(slot: TopodSlotOptions, bun: string): Promise<void> {
  await withReclaimableTopodFence(
    slot,
    () => noteTopodLeavesBun(slot, bun),
    async () => {}
  ).catch((error: unknown) => console.warn('[topod] Could not save the move to Node:', error))
}

type TopodTarget = Parameters<typeof materializeTopodArtifact>[0]

// Packaged templates cannot change during this session; avoid repeated hashing.
const bundledVersions = new Map<TopodTarget, Promise<string | null>>()

/** This build's topod version for `target`; null when the build bundles none for it. */
export function bundledManagedTopodVersion(target: TopodTarget): Promise<string | null> {
  let version = bundledVersions.get(target)
  if (!version) {
    version = materializeTopodArtifact(target).then(readLocalFullVersion, (error: unknown) => {
      if (
        error instanceof TopodHostUnsupportedError ||
        error instanceof TopodArtifactsUnavailableError
      ) {
        return null
      }
      throw error
    })
    // A transient local failure must not stick for the session.
    version.catch(() => bundledVersions.delete(target))
    bundledVersions.set(target, version)
  }
  return version
}
