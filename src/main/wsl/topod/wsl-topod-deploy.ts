import {
  endTopodLaunchBlockStreaksOn,
  topodRecoveryRefusalError
} from '../../managed-server/activation/topod-launch-blocked'
import type { WslHostDeferredUpdate } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import type { WslTopodLaunch, WslTopodDeployOptions } from './wsl-topod-launch-contract'
/** Reuses SSH installation, activation journals/fences and admission over wsl.exe. The connection pairs through the reported loopback port. */
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { TOPOD_MANAGED_REMOTE_PORT } from '../../../shared/remote-runtime/topod-lifecycle/topod-managed-runtime'
import type { ServeReadiness } from '../../server/serve-readiness'
import { recoverInterruptedTopodActivation } from '../../managed-server/activation/topod-activation-recovery'
import { readTopodActivationRecord } from '../../managed-server/activation/topod-activation-record-store'
import { materializeTopodArtifact } from '../../topod/artifact-slots/topod-artifact-materializer'
import type { TopodHostTransport } from '../../managed-server/install/topod-host-transport'
import { topodBoundPort } from '../../managed-server/lifecycle/topod-managed-bound-port'
import { managedTopodSlot } from '../../managed-server/lifecycle/topod-managed-runtime-context'
import { isWaitingTopodUpdateDeferral } from '../../managed-server/lifecycle/topod-managed-auto-update'
import { clearTopodUpdateFailedThisLaunch } from '../../managed-server/lifecycle/topod-managed-update-failure-memory'
import type { TopodUpdateIntent } from '../../managed-server/lifecycle/topod-managed-update-decision'
import type { TopodActivationRecord } from '../../managed-server/activation/topod-activation-record'
import { errorMessage } from '../../../shared/errors/error-message'
import { pruneWslTopodVersionsUntilClean } from './wsl-topod-version-gc-memo'
import { pruneSupersededTopodCandidates } from '../../managed-server/lifecycle/topod-managed-version-gc'
import { wakeAlreadyActiveTopod } from '../../managed-server/lifecycle/topod-already-active-wake'
import { TopodActiveReadinessError } from '../../managed-server/activation/topod-active-readiness'
import { WslDistroNotRunningError } from './wsl-topod-connection-errors'
import { refuseUninstalled } from './wsl-topod-install-refusal'
import {
  deployTopod,
  type TopodDeployOptions
} from '../../managed-server/install/topod-remote-deploy'
import { isWslMoveUnderwayOnHost } from '../../persistence/moving-wsl-projects/orchestration/wsl-move-running-moves'
import { readLocalFullVersion } from '../../managed-server/install/remote-versioned-install'
import { createWslDistroHolder } from '../discovery/wsl-distro-holder'

import { defaultWslTopodEnvironmentId, wslTopodHostTarget } from './wsl-topod-environment-id'
import { readWslDistroRegistryIdShared } from '../discovery/wsl-distro-registry-id'
import type { WslTopodHostTarget } from './wsl-topod-host-target'
import { createWslTopodHostTransport } from './wsl-topod-host-transport'
import { holdWslDistroWithContext } from './wsl-topod-held-context'
import { deployWslTopodWithOneFence } from './wsl-topod-one-fence-deploy'
import { removeFailedFreshWslTopodInstall } from './wsl-topod-failed-install-removal'
import {
  probeWslActiveTopod,
  readWslTopodPid,
  type WslTopodLaunchMode
} from './wsl-topod-active-probe'
import { relaunchAsWslHost } from './wsl-topod-host-relaunch'
import { wslTopodConnectStateHints } from './wsl-topod-connect-state-snapshot'
import { readWslTopodIncumbent, type WslTopodIncumbent } from './wsl-topod-incumbent'
import { adoptUnrecordedWslTopod } from './wsl-topod-instance-adoption'
import {
  admitWslTopodLaunch,
  readRestoredWslTopodRecord,
  recordWslTopodUpdateFailure,
  wslTopodDeferredUpdate,
  wslTopodDeferralFailure,
  wslTopodDeployPolicy
} from './wsl-topod-update-admission'
import { withLeftoversSetAside } from './wsl-topod-set-aside-leftovers'
import { withOwnBuildLaunchEnv } from './wsl-topod-own-build-launch-env'
import { WSL_NODE_RUNTIME_DOWNLOAD_BUDGET } from '../execution/wsl-node-runtime-download-budget'

/** Until the persisted deployment record assigns one, the environment is keyed per distro. */
export { defaultWslTopodEnvironmentId }
const userDataPath = (): string => getAppEnvironment().getPath('userData')

export async function deployAndLaunchWslTopod(
  distro: string,
  options: WslTopodDeployOptions = {}
): Promise<WslTopodLaunch> {
  const name = distro.trim()
  if (!name) {
    throw new Error('A WSL distro name is required')
  }
  const target = wslTopodHostTarget(name, options)
  const conn = options.createTransport?.(target) ?? createWslTopodHostTransport({ target })
  try {
    return await launchOverTransport(name, target, withLeftoversSetAside(conn, options), options)
  } finally {
    conn.dispose?.()
  }
}

async function launchOverTransport(
  name: string,
  target: WslTopodHostTarget,
  transport: TopodHostTransport,
  options: WslTopodDeployOptions
): Promise<WslTopodLaunch> {
  const { signal } = options
  let ownBuildVersion: string | null = null
  // Set by the serving probe; readyLaunch reads the pid itself for any other version.
  let probed: { fullVersion: string; pid: number | null } | null = null
  const conn = withOwnBuildLaunchEnv(transport, () => ownBuildVersion)
  // Acquire a holder before launch or WSL can idle-stop topod's distro.
  const holder = options.holder ?? createWslDistroHolder({ userDataPath: userDataPath() })
  // Read GUID alongside deploy; failure leaves the record without one.
  const distroId = (options.readRegistryId ?? readWslDistroRegistryIdShared)(name).catch(() => null)
  // No starting-distro stage: the Add boots a cold distro and says so before this; holding one never boots it.
  const first = await holdWslDistroWithContext(name, target, conn, holder, options)
  const { connectState, launchIdentity } = first
  let context = first.context
  const hints = wslTopodConnectStateHints(connectState, context.activationRecord)
  const slot = managedTopodSlot(context, TOPOD_MANAGED_REMOTE_PORT, signal)
  const recovery = await recoverInterruptedTopodActivation(slot, connectState ?? undefined)
  if (recovery.outcome === 'pending' || recovery.outcome === 'refused') {
    // A guard refusal keeps its verdict, so a lasting one ends the retry ladder.
    throw topodRecoveryRefusalError(recovery)
  }
  if (recovery.outcome === 'recovered') {
    context = { ...context, activationRecord: await readTopodActivationRecord(slot) }
  }
  // Adopt unrecorded topod before deploy/wake or its instance lock blocks launch.
  const adoption = await adoptUnrecordedWslTopod(
    slot,
    context.activationRecord,
    undefined,
    hints.instanceLock(context.activationRecord)
  )
  if (adoption.outcome === 'adopted') {
    context = { ...context, activationRecord: adoption.record }
  }
  await refuseUninstalled(name, options, holder, launchIdentity, context)
  options.onStage?.('installing-server')
  const localTopodDir = await materializeTopodArtifact(context.serverTarget, {
    signal,
    trustVerificationRecord: true,
    ...(options.templateDir ? { templateDir: options.templateDir } : {})
  })
  const appVersion = getAppEnvironment().getVersion()
  const candidateVersion = readLocalFullVersion(localTopodDir)
  ownBuildVersion = candidateVersion
  const failureHost = { kind: 'wsl', id: target.id } as const
  const intent = options.intent ?? 'connect'
  const admit = (record: TopodActivationRecord, admitIntent: TopodUpdateIntent) =>
    admitWslTopodLaunch(
      {
        slot,
        record,
        candidateVersion,
        appVersion,
        host: failureHost,
        intent: admitIntent,
        moveRunning: isWslMoveUnderwayOnHost(userDataPath(), name)
      },
      name,
      readyLaunch
    )
  const admitted = await admit(context.activationRecord, intent)
  if ('outcome' in admitted) {
    return admitted
  }
  context = { ...context, activationRecord: admitted }
  const incumbentVersion = context.activationRecord.active
  // Only version changes need incumbent census; same-version connects deploy as no-ops.
  const incumbent: WslTopodIncumbent | null =
    incumbentVersion && incumbentVersion !== candidateVersion
      ? await (options.readIncumbent ?? readWslTopodIncumbent)({
          context,
          slot,
          paired: options.pairedOffer ?? null,
          assessChatRestart: intent !== 'connect',
          candidateVersion
        })
      : null
  const deployOnce = (extra: Partial<TopodDeployOptions>) =>
    deployTopod({
      ...slot,
      conn,
      localTopodDir,
      target: context.serverTarget,
      ...wslTopodDeployPolicy(context, appVersion, intent, options.pastLiveTerminals),
      ...(incumbent
        ? {
            census: incumbent.census,
            recountCensus: incumbent.recount,
            releaseIncumbentAdmission: incumbent.releaseAdmission
          }
        : {}),
      appVersion,
      recordedNodeRuntimeProbe: true,
      localWslHost: true,
      nodeRuntimeDownload: WSL_NODE_RUNTIME_DOWNLOAD_BUDGET,
      onInstallLockWait: options.onInstallLockWait,
      ...extra
    }).catch((error: unknown) => {
      if (!signal?.aborted) {
        recordWslTopodUpdateFailure(failureHost, incumbentVersion, {
          code: 'topod_update_failed',
          reason: errorMessage(error)
        })
      }
      throw error
    })
  const { deployed, woken } = await deployWslTopodWithOneFence(
    slot,
    deployOnce,
    hints.deployPreRead(context.activationRecord)
  )
  if (deployed.outcome === 'installed-not-activated') {
    await removeFailedFreshWslTopodInstall(slot, deployed)
    const failure = wslTopodDeferralFailure(deployed)
    recordWslTopodUpdateFailure(failureHost, incumbentVersion, failure)
    const restored =
      incumbentVersion && failure ? await readRestoredWslTopodRecord(slot, incumbentVersion) : null
    if (restored) {
      // After rollback proof, serve the restored incumbent on this connect too.
      const retried = await admit(restored, 'connect')
      if ('outcome' in retried) {
        return retried
      }
    }
    const deferredUpdate = await wslTopodDeferredUpdate(slot, deployed, appVersion, {
      version: incumbentVersion,
      census: incumbent?.census
    })
    // Live-terminal deferrals keep the incumbent serving until Update/Force.
    if (
      incumbentVersion &&
      incumbent?.readiness &&
      isWaitingTopodUpdateDeferral(deployed.code) &&
      // Another client may have activated since census; refuse stale incumbent assumptions.
      (await readTopodActivationRecord(slot)).active === incumbentVersion
    ) {
      const serving = {
        fullVersion: incumbentVersion,
        readiness: incumbent.readiness
      }
      await pruneSupersededTopodCandidates(slot, context.serverTarget, deployed.fullVersion)
      return { ...(await readyLaunch(serving)), deferredUpdate }
    }
    const launchBlocked = incumbent?.launchBlocked
    return {
      outcome: 'deferred',
      distro: name,
      ...deferredUpdate,
      ...(launchBlocked ? { launchBlocked } : {})
    }
  }
  clearTopodUpdateFailedThisLaunch(failureHost)
  options.onStage?.('connecting')
  // A holder, not a let: control flow would not see the probe closure set it.
  const launch: { mode: WslTopodLaunchMode } = { mode: 'unknown' }
  const probe = async () => {
    const answer = await probeWslActiveTopod(context, localTopodDir, deployed.fullVersion, signal)
    probed = { fullVersion: deployed.fullVersion, pid: answer.pid }
    launch.mode = answer.launch
    return answer.readiness
  }
  let notWslHost: WslHostDeferredUpdate | null = null
  let readiness: ServeReadiness
  if (deployed.outcome === 'already-active') {
    // A stopped distro ended the active slot with it; the one-fence deploy already woke it.
    await (woken ? null : wakeAlreadyActiveTopod(slot))
    // Why once more: on a distro still booting, the topod the wake saw serving can exit before
    // the probe; that is a stopped slot to start, not a failed connect.
    readiness = await probe().catch(async (error: unknown) => {
      if (!(error instanceof TopodActiveReadinessError) || error.verdict !== 'exited') {
        throw error
      }
      // A `wsl --shutdown` during a no-boot connect must not be undone by this second wake.
      if (options.requireRunning && !(await options.requireRunning())) {
        throw new WslDistroNotRunningError(name)
      }
      await wakeAlreadyActiveTopod(slot)
      return probe()
    })
    // Started without the WSL host marker (#43632): restart it as one when no terminal or chat runs.
    if (launch.mode === 'other') {
      const relaunch = await relaunchAsWslHost({
        environmentId: target.id,
        context,
        slot,
        fullVersion: deployed.fullVersion,
        paired: options.pairedOffer ?? null,
        moveRunning: isWslMoveUnderwayOnHost(userDataPath(), name),
        readIncumbent: options.readIncumbent,
        reprobe: async () => ({ readiness: await probe(), launch: launch.mode })
      })
      if (!relaunch.ready) {
        return { outcome: 'deferred', distro: name, ...relaunch.deferredUpdate }
      }
      readiness = relaunch.readiness ?? readiness
      notWslHost = relaunch.deferredUpdate
    }
  } else {
    readiness = await probe()
  }
  await pruneWslTopodVersionsUntilClean(target.id, {
    slot,
    serverTarget: context.serverTarget,
    activeVersion: deployed.fullVersion,
    readiness
  })
  const ready = await readyLaunch({ fullVersion: deployed.fullVersion, readiness })
  return notWslHost ? { ...ready, deferredUpdate: notWslHost } : ready

  async function readyLaunch(serving: {
    fullVersion: string
    readiness: ServeReadiness
  }): Promise<Extract<WslTopodLaunch, { outcome: 'ready' }>> {
    // Every ready connect ends here, adopted or already serving included: the host serves.
    endTopodLaunchBlockStreaksOn(transport)
    // The serving probe already read it; an admission that serves an incumbent did not.
    const pid =
      probed?.fullVersion === serving.fullVersion
        ? probed.pid
        : await readWslTopodPid(context, serving.fullVersion, signal)
    return {
      outcome: 'ready',
      distro: name,
      distroId: await distroId,
      port: topodBoundPort(serving.readiness) ?? TOPOD_MANAGED_REMOTE_PORT,
      fullVersion: serving.fullVersion,
      pid,
      readiness: serving.readiness,
      ...launchIdentity,
      ...(adoption.outcome === 'adopted'
        ? { adoptedInstance: { version: adoption.version, pid: adoption.pid } }
        : {})
    }
  }
}
