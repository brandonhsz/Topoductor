import {
  endTopodLaunchBlockStreaksOn,
  topodRecoveryRefusalError
} from '../../managed-server/activation/topod-launch-blocked'
import type { WslTopodLaunch, WslTopodDeployOptions } from './wsl-topod-launch-contract'
/** Reuses SSH installation, activation journals/fences and admission over wsl.exe. The connection pairs through the reported loopback port. */
import { getAppEnvironment } from '#shared/app-lifecycle/app-environment'
import { TOPOD_MANAGED_REMOTE_PORT } from '#shared/remote-runtime/topod-lifecycle/topod-managed-runtime'
import type { ServeReadiness } from '../../server/serve-readiness'
import { recoverInterruptedTopodActivation } from '../../managed-server/activation/topod-activation-recovery'
import { readTopodActivationRecord } from '../../managed-server/activation/topod-activation-record-store'
import { materializeTopodArtifact } from '../../topod/artifact-slots/topod-artifact-materializer'
import type { TopodHostTransport } from '../../managed-server/install/topod-host-transport'
import { topodBoundPort } from '../../managed-server/lifecycle/topod-managed-bound-port'
import { computeLocalTopodBuildHash } from '../../managed-server/install/topod-local-build-hash'
import { resolveTopodSlotIdentity } from '../../managed-server/activation/topod-recovery-slot'
import { managedTopodSlot } from '../../managed-server/lifecycle/topod-managed-runtime-context'
import { isWaitingTopodUpdateDeferral } from '../../managed-server/lifecycle/updates/topod-managed-auto-update'
import { clearTopodUpdateFailedThisLaunch } from '../../managed-server/lifecycle/updates/topod-managed-update-failure-memory'
import type { TopodUpdateIntent } from '../../managed-server/lifecycle/updates/topod-managed-update-decision'
import type { TopodActivationRecord } from '../../managed-server/activation/topod-activation-record'
import { errorMessage } from '#shared/errors/error-message'
import { pruneWslTopodVersionsUntilClean } from './wsl-topod-version-gc-memo'
import { pruneSupersededTopodCandidates } from '../../managed-server/lifecycle/topod-managed-version-gc'
import { refuseUninstalled } from './wsl-topod-install-refusal'
import type { TopodDeployOptions } from '../../managed-server/install/topod-remote-deploy'
import { isWslMoveUnderwayOnHost } from '../../persistence/moving-wsl-projects/orchestration/wsl-move-running-moves'
import { readLocalFullVersion } from '../../managed-server/install/remote-versioned-install'
import { createWslDistroHolder } from '../discovery/wsl-distro-holder'

import { defaultWslTopodEnvironmentId, wslTopodHostTarget } from './wsl-topod-environment-id'
import {
  readWslDistroRegistryIdShared,
  rereadWslDistroRegistryIdShared
} from '../discovery/wsl-distro-registry-id'
import type { WslTopodHostTarget } from './wsl-topod-host-target'
import { createWslTopodHostTransport } from './wsl-topod-host-transport'
import { holdWslDistroWithContext } from './wsl-topod-held-context'
import { wakeThenProbeWslTopod } from './wsl-topod-active-wake'
import { deployWslTopodWithOneFence } from './wsl-topod-one-fence-deploy'
import { removeFailedFreshWslTopodInstall } from './wsl-topod-failed-install-removal'
import { probeWslActiveTopod, readWslTopodPid } from './wsl-topod-active-probe'
import { relaunchUnlessMoveReady } from './wsl-topod-host-relaunch'
import { wslTopodConnectStateHints } from './connection/wsl-topod-connect-state-snapshot'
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
import {
  chooseWslTopodRuntime,
  deployWslTopodRuntime,
  leaveUnansweredWslBunServer,
  noteUnansweredWslServer,
  wakeWslBunServer
} from './wsl-topod-runtime-choice'
import { TopodActiveReadinessError } from '../../managed-server/activation/topod-active-readiness'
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
  } catch (error) {
    // Its process runs but published no usable readiness: the next connect checks whether it hangs.
    if (error instanceof TopodActiveReadinessError && error.verdict === 'rejected') {
      noteUnansweredWslServer(name)
    }
    throw error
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
  const { signal, onStep = () => {} } = options
  const ownBuildVersions = new Set<string>()
  // Set by the serving probe; readyLaunch reads the pid itself for any other version.
  let probed: { fullVersion: string; pid: number | null } | null = null
  const conn = withOwnBuildLaunchEnv(transport, (version) => ownBuildVersions.has(version))
  // Acquire a holder before launch or WSL can idle-stop topod's distro.
  const holder = options.holder ?? createWslDistroHolder({ userDataPath: userDataPath() })
  // Read GUID alongside deploy; failure leaves the record without one. A cached one hides a replacement.
  const readId = options.recordedDistroId
    ? rereadWslDistroRegistryIdShared
    : readWslDistroRegistryIdShared
  let distroId = (options.readRegistryId ?? readId)(name).catch(() => null)
  // No starting-distro stage: the Add boots a cold distro and says so before this; holding one never boots it.
  onStep('host-facts')
  const first = await holdWslDistroWithContext(name, target, conn, holder, options, distroId)
  const { connectState, launchIdentity } = first
  let context = first.context
  const hints = wslTopodConnectStateHints(connectState, context.activationRecord)
  const slot = managedTopodSlot(context, TOPOD_MANAGED_REMOTE_PORT, signal)
  onStep('recovery')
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
    name,
    context.activationRecord,
    undefined,
    hints.instanceLock(context.activationRecord)
  )
  if (adoption.outcome === 'adopted') {
    context = { ...context, activationRecord: adoption.record }
  }
  context = {
    ...context,
    activationRecord: await leaveUnansweredWslBunServer(slot, name, context.activationRecord)
  }
  await refuseUninstalled(name, options, holder, launchIdentity, context)
  options.onStage?.('installing-server')
  onStep('install-check')
  const localTopodDir = await materializeTopodArtifact(context.serverTarget, {
    signal,
    trustVerificationRecord: true,
    ...(options.templateDir ? { templateDir: options.templateDir } : {})
  })
  const appVersion = getAppEnvironment().getVersion()
  const failureHost = { kind: 'wsl', id: target.id } as const
  const choice = await chooseWslTopodRuntime(context, await readLocalFullVersion(localTopodDir))
  const { version: candidateVersion, switchesRuntime } = choice
  ownBuildVersions.add(choice.bundled).add(candidateVersion)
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
          assessChatRestart: intent !== 'connect' || switchesRuntime,
          keepRunningTurns: switchesRuntime,
          candidateVersion
        })
      : null
  const deployOnce = (extra: Partial<TopodDeployOptions>) => {
    const input = {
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
      nodeRuntimeDownload: {
        ...WSL_NODE_RUNTIME_DOWNLOAD_BUDGET,
        onDownload: options.onNodeDownload
      },
      onInstallLockWait: options.onInstallLockWait,
      ...extra
    }
    return deployWslTopodRuntime(input, choice).catch((error: unknown) => {
      if (!signal?.aborted) {
        recordWslTopodUpdateFailure(failureHost, incumbentVersion, {
          code: 'topod_update_failed',
          reason: errorMessage(error)
        })
      }
      throw error
    })
  }
  onStep('launch')
  const { deployed, woken } =
    (await wakeWslBunServer(slot, target, choice, incumbentVersion)) ??
    (await deployWslTopodWithOneFence(
      slot,
      deployOnce,
      hints.deployPreRead(context.activationRecord)
    ))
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
    const launchBlocked = deployed.launchBlocked ?? incumbent?.launchBlocked
    return {
      outcome: 'deferred',
      distro: name,
      ...deferredUpdate,
      ...(launchBlocked ? { launchBlocked } : {}),
      ...(deployed.quotedError ? { quotedError: deployed.quotedError } : {})
    }
  }
  clearTopodUpdateFailedThisLaunch(failureHost)
  options.onStage?.('connecting')
  onStep('readiness')
  const buildHash =
    deployed.fullVersion === choice.bundled
      ? computeLocalTopodBuildHash(localTopodDir)
      : (await resolveTopodSlotIdentity(slot, deployed.fullVersion)).buildHash
  const probe = async () => {
    const answer = await probeWslActiveTopod(context, buildHash, deployed.fullVersion, signal)
    probed = { fullVersion: deployed.fullVersion, pid: answer.pid }
    return answer
  }
  const served =
    deployed.outcome === 'already-active'
      ? await wakeThenProbeWslTopod({ slot, distro: name, woken }, options, probe)
      : await probe()
  const relaunch = await relaunchUnlessMoveReady({
    environmentId: target.id,
    context,
    slot,
    fullVersion: deployed.fullVersion,
    paired: options.pairedOffer ?? null,
    moveRunning: () => isWslMoveUnderwayOnHost(userDataPath(), name),
    readIncumbent: options.readIncumbent,
    launch: served.launch,
    connectDistroId: await distroId,
    rereadDistroId: () =>
      (distroId = (options.readRegistryId ?? rereadWslDistroRegistryIdShared)(name)),
    reprobe: probe
  })
  if (relaunch?.ready === false) {
    return { outcome: 'deferred', distro: name, ...relaunch.deferredUpdate }
  }
  const readiness = relaunch?.readiness ?? served.readiness
  onStep('prune')
  await pruneWslTopodVersionsUntilClean(target.id, {
    slot,
    serverTarget: context.serverTarget,
    activeVersion: deployed.fullVersion,
    readiness
  })
  const ready = await readyLaunch({ fullVersion: deployed.fullVersion, readiness })
  return { ...ready, ...(relaunch?.deferredUpdate && { deferredUpdate: relaunch.deferredUpdate }) }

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
