import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { TOPOD_VERSION_FILENAME } from '../../../shared/remote-runtime/topod-distribution/topod-artifacts'
import {
  mayMoveTopodToBun,
  topodRuntimePairOf
} from '../../../shared/remote-runtime/topod-distribution/topod-runtime-fallback'
import { materializeTopodArtifact } from '../../topod/artifact-slots/topod-artifact-materializer'
import { readTopodBunTemplate } from '../../topod/artifact-slots/topod-bun-template'
import {
  findBunLinuxServer,
  isBunLinuxServerTarget,
  type PackedTopodSlot
} from '../../topod/bun-linux-server/bun-linux-server-delivery'
import { linuxServerSelection } from '../../bun-runtime/linux-server-selection'
import type { TopodActivationRecord } from '../activation/topod-activation-record'
import { readTopodRuntimeFallbackState } from '../activation/topod-runtime-fallback-store'
import type { TopodHostTarget } from '../install/topod-host-transport'
import type { TopodRemoteContext } from '../install/topod-remote-context'
import type { TopodRemoteExecTarget } from '../install/topod-remote-runtime-control'
import {
  TOPOD_INSTALL_MODEL,
  TOPOD_STANDALONE_INSTALL_MODEL
} from '../install/remote-install-model'
import {
  computeRemoteInstallDir,
  isRemoteInstallComplete
} from '../install/remote-versioned-install'

export type TopodBunOffer = {
  version: string
  bunVersion: string
  localTopodDir: string
  /** A downloaded build. It is only started where it was installed in the background beforehand. */
  packed?: PackedTopodSlot
}

/** The directory was just verified by its store, marker included. */
export async function slotVersion(localTopodDir: string): Promise<string> {
  return (await readFile(join(localTopodDir, TOPOD_VERSION_FILENAME), 'utf8')).trim()
}

export async function readTopodBunOffer(
  target: NodeRuntimeTarget,
  signal?: AbortSignal
): Promise<TopodBunOffer | null> {
  const selection = linuxServerSelection(target)
  if (selection === 'leave') {
    return null
  }
  const template = await readTopodBunTemplate(target)
  if (template) {
    const localTopodDir = await materializeTopodArtifact(target, {
      templateDir: template.templateDir,
      signal
    })
    return {
      version: await slotVersion(localTopodDir),
      bunVersion: template.bunVersion,
      localTopodDir
    }
  }
  const downloaded =
    selection === 'on' && isBunLinuxServerTarget(target) ? await findBunLinuxServer(target) : null
  return (
    downloaded && {
      version: downloaded.version,
      bunVersion: downloaded.bunVersion,
      localTopodDir: downloaded.slotDir,
      packed: downloaded.packed
    }
  )
}

export function isBunSlotInstalled(
  target: TopodRemoteExecTarget & { remoteHome: string },
  serverTarget: NodeRuntimeTarget,
  version: string
): Promise<boolean> {
  return isRemoteInstallComplete(
    target.conn,
    {
      ...TOPOD_STANDALONE_INSTALL_MODEL,
      requiredArtifacts: (host) =>
        TOPOD_STANDALONE_INSTALL_MODEL.requiredArtifacts(host, serverTarget)
    },
    computeRemoteInstallDir(TOPOD_INSTALL_MODEL, target.remoteHome, version),
    target.host,
    { signal: target.signal, checkGcClaim: true }
  )
}

type TopodConnectChoice = {
  version: string | null
  /** Both servers use one terminal daemon, so open terminals are no reason to wait. */
  switchesRuntime: boolean
  leavesBun?: string
}

/** What a connect runs in place of `installed`, the build that is already right for this app version. */
export async function topodForConnect(
  context: TopodRemoteContext<TopodHostTarget>,
  record: TopodActivationRecord,
  bundled: string | null,
  installed: string | null
): Promise<TopodConnectChoice> {
  const keep = { version: installed, switchesRuntime: false }
  const selection = linuxServerSelection(context.serverTarget)
  if (selection === 'off' || !bundled || context.host.os !== 'linux') {
    return keep
  }
  const target = { ...context, conn: context.connection }
  if (selection === 'leave') {
    // A Bun server that must go does not wait for its terminals to end; their Node daemon keeps them.
    const state = record.active === bundled ? null : await readTopodRuntimeFallbackState(target)
    const leavesBun = (state && topodRuntimePairOf(state, record.active)?.bun) ?? undefined
    return { version: bundled, switchesRuntime: leavesBun !== undefined, leavesBun }
  }
  // A new app version always lands on Node first, so a connect never waits for the Bun server.
  const offer = record.active === bundled ? await readTopodBunOffer(context.serverTarget) : null
  if (!offer?.packed || !(await isBunSlotInstalled(target, context.serverTarget, offer.version))) {
    return keep
  }
  const state = await readTopodRuntimeFallbackState(target)
  // The daemon is this Node server's own, so open terminals do not end up on a mixed pair.
  return state && mayMoveTopodToBun(state, { bun: offer.version, bunRuntime: offer.bunVersion })
    ? { version: offer.version, switchesRuntime: true }
    : keep
}
