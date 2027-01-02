/** Deploys a Bun server over SSH only with its Node partner installed first, and settles on Node if Bun cannot serve. */
import { join } from 'node:path'
import { getAppEnvironment } from '#shared/app-lifecycle/app-environment'
import {
  mayMoveTopodToBun,
  topodRuntimePairOf
} from '#shared/remote-runtime/topod-distribution/topod-runtime-fallback'
import { errorMessage } from '#shared/errors/error-message'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import type { TopodHostTarget } from '../install/topod-host-transport'
import type { TopodRemoteContext } from '../install/topod-remote-context'
import type { TopodActivationRecord } from '../activation/topod-activation-record'
import { readTopodActivationRecord } from '../activation/topod-activation-record-store'
import {
  noteTopodBunFailure,
  readTopodRuntimeFallbackState,
  recordTopodRuntimePair
} from '../activation/topod-runtime-fallback-store'
import { topodNodeRuntimeInstallOptions } from '../install/node-runtime/topod-node-runtime-install-options'
import {
  deployTopod,
  type TopodDeployOptions,
  type TopodDeployResult
} from '../install/topod-remote-deploy'
import { installTopodBundle } from '../install/topod-remote-install'
import type { InstallTopodBundleOptions } from '../install/upload/topod-remote-stage-reuse'
import { preflightInstalledTopod } from '../install/launch/topod-remote-preflight'
import { TOPOD_INSTALL_MODEL } from '../install/remote-install-model'
import { computeRemoteInstallDir } from '../install/remote-versioned-install'
import type { PackedSlotSource } from '../install/upload/topod-packed-slot-upload'
import { isBunSlotInstalled, readTopodBunOffer, slotVersion } from './topod-bun-offer'
import { withReclaimableTopodFence } from './topod-managed-wake'

type DeployInput = TopodDeployOptions &
  Required<Pick<TopodDeployOptions, 'localTopodDir' | 'target'>>

type TopodSlotInstallInput = Pick<
  DeployInput,
  'conn' | 'host' | 'remoteHome' | 'target' | 'localTopodDir'
> &
  Partial<DeployInput> &
  Pick<InstallTopodBundleOptions, 'replaceInstalled' | 'keepPresentNode'>

/** The result, with the bundle the host was left on or offered last. */
type RuntimeDeploy = { result: TopodDeployResult; localTopodDir: string }

/** `localTopodDir` is the Node bundle, which is also what every host without a Bun offer gets. */
export async function deployTopodForHost(input: DeployInput): Promise<RuntimeDeploy> {
  const deploy = async (
    localTopodDir: string,
    packed?: PackedSlotSource
  ): Promise<RuntimeDeploy> => ({
    result: await deployTopod({ ...input, localTopodDir, packed }),
    localTopodDir
  })
  const node = (): Promise<RuntimeDeploy> => deploy(input.localTopodDir)
  const offer =
    input.host.os === 'linux' ? await readTopodBunOffer(input.target, input.signal) : null
  if (!offer || (offer.packed && !(await isBunSlotInstalled(input, input.target, offer.version)))) {
    return node()
  }
  const { version: bun, bunVersion } = offer
  const state = await readTopodRuntimeFallbackState(input)
  if (!state || !mayMoveTopodToBun(state, { bun, bunRuntime: bunVersion })) {
    return node()
  }
  // Pairing below uploads and takes the fence, so later deploys check the host again.
  input = { ...input, preRead: undefined }
  const nodeVersion = await slotVersion(input.localTopodDir)
  const { active } = await readTopodActivationRecord(input)
  if (active !== bun || !topodRuntimePairOf(state, bun)) {
    const refusal = await installNodePartner(input, nodeVersion)
    if (refusal) {
      console.warn(`[topod] ${input.conn.getTarget().label} stays on the Node server: ${refusal}`)
      return node()
    }
    // Fenced, so it cannot overwrite a failure another desktop is recording.
    const paired = await withReclaimableTopodFence(
      input,
      () => recordTopodRuntimePair(input, { bun, node: nodeVersion, bunRuntime: bunVersion }),
      () => false
    )
    if (!paired) {
      return node()
    }
  }
  const deployed = await deploy(
    offer.localTopodDir,
    offer.packed && {
      slot: offer.packed,
      nodeSlotDir: computeRemoteInstallDir(TOPOD_INSTALL_MODEL, input.remoteHome, nodeVersion)
    }
  )
  const { result } = deployed
  if (result.outcome !== 'installed-not-activated') {
    return deployed
  }
  // An unanswered check says nothing about the build; the next connect asks again.
  if (!result.startCheckFailed || result.code === 'topod_candidate_preflight_unanswered') {
    // The same Topo version already serves on Node, so there is no update to hold back.
    return active === nodeVersion ? node() : deployed
  }
  console.warn(
    `[topod] Bun server ${bun} failed on ${input.conn.getTarget().label}: ${result.reason}`
  )
  await withReclaimableTopodFence(
    input,
    () =>
      noteTopodBunFailure(input, bun, { kind: 'conclusive', reason: result.reason }, warnUnsaved),
    () => null
  )
  return node()
}

function warnUnsaved(error: unknown): void {
  console.warn('[topod] Could not save the host runtime choice:', error)
}

/** Installs a slot without activating it and answers its folder on the host. */
export async function installTopodSlot(
  input: TopodSlotInstallInput,
  fullVersion: string
): Promise<string> {
  const remoteInstallDir = computeRemoteInstallDir(
    TOPOD_INSTALL_MODEL,
    input.remoteHome,
    fullVersion
  )
  const cacheRoot =
    input.runtimeCacheRoot ?? join(getAppEnvironment().getPath('userData'), 'topod-artifacts')
  await installTopodBundle(
    { ...input, ...topodNodeRuntimeInstallOptions(input.target, cacheRoot, input) },
    fullVersion,
    remoteInstallDir
  )
  return remoteInstallDir
}

/** Null once the Node build is installed and proved it loads on this host. */
async function installNodePartner(input: DeployInput, fullVersion: string): Promise<string | null> {
  try {
    const remoteInstallDir = await installTopodSlot(input, fullVersion)
    await preflightInstalledTopod({ ...input, remoteInstallDir, fullVersion })
    return null
  } catch (error) {
    input.signal?.throwIfAborted()
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return `its Node partner could not be installed or loaded: ${errorMessage(error)}`
  }
}

/** This build as the host has it: a Bun server whose Node partner is the bundled one is already current. */
export async function installedFormOfTopod(
  context: TopodRemoteContext<TopodHostTarget>,
  record: TopodActivationRecord,
  bundled: string | null
): Promise<string | null> {
  // Partners share a Topo version, so a host on another one needs no further read.
  if (
    !bundled ||
    !record.active ||
    record.active === bundled ||
    record.activeAppVersion !== getAppEnvironment().getVersion() ||
    context.host.os !== 'linux'
  ) {
    return bundled
  }
  const state = await readTopodRuntimeFallbackState({ ...context, conn: context.connection })
  const pair = state && topodRuntimePairOf(state, record.active)
  return pair?.node === bundled ? pair.bun : bundled
}
