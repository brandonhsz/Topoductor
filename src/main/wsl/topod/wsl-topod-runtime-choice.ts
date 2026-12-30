/** Where a WSL connect differs once its distro may run Topo's server on Bun; the choice itself is SSH's. */
import type { TopodActivationRecord } from '../../managed-server/activation/topod-activation-record'
import { readTopodActivationRecord } from '../../managed-server/activation/topod-activation-record-store'
import type { TopodSlotOptions } from '../../managed-server/activation/topod-recovery-slot'
import type { TopodRemoteContext } from '../../managed-server/install/topod-remote-context'
import {
  deployTopod,
  type TopodDeployResult
} from '../../managed-server/install/topod-remote-deploy'
import { wakeAlreadyActiveTopod } from '../../managed-server/lifecycle/topod-already-active-wake'
import {
  deployTopodForHost,
  installedFormOfTopod
} from '../../managed-server/lifecycle/topod-bun-deploy'
import { topodForConnect } from '../../managed-server/lifecycle/topod-bun-offer'
import { noteLeavesBun } from '../../managed-server/lifecycle/updates/topod-managed-auto-update'
import { getManagedTopodCrashLoopBrake } from '../../managed-server/lifecycle/topod-managed-crash-loop'
import { leaveSilentBunServer } from '../../managed-server/lifecycle/topod-managed-serving'
import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import type { WslTopodHostTarget } from './wsl-topod-host-target'

export type WslTopodRuntimeChoice = {
  /** The Node server this app bundles. */
  bundled: string
  /** What this connect should leave running. */
  version: string
  /** Same Topo version on the other runtime: its terminals carry over, so they are no reason to wait. */
  switchesRuntime: boolean
  leavesBun?: string
}

const unanswered = new Set<string>()
/** A move to Bun that failed is not tried again before the next app start. */
const failedMoves = new Set<string>()

/** Its process runs but its bridge got no answer; the next connect asks a Bun server in the distro itself. */
export function noteUnansweredWslServer(distro: string): void {
  unanswered.add(wslDistroHolderKey(distro))
}

/** The record to go on with, after a Bun server that stopped answering made way for its Node one. */
export async function leaveUnansweredWslBunServer(
  slot: TopodSlotOptions,
  distro: string,
  record: TopodActivationRecord
): Promise<TopodActivationRecord> {
  return unanswered.delete(wslDistroHolderKey(distro)) && (await leaveSilentBunServer(slot, distro))
    ? readTopodActivationRecord(slot)
    : record
}

export async function chooseWslTopodRuntime(
  context: TopodRemoteContext<WslTopodHostTarget>,
  bundled: string
): Promise<WslTopodRuntimeChoice> {
  const record = context.activationRecord
  const installed = await installedFormOfTopod(context, record, bundled)
  const { version, ...change } = await topodForConnect(context, record, bundled, installed)
  return change.switchesRuntime && !change.leavesBun && failedMoves.has(context.target.id)
    ? { bundled, version: bundled, switchesRuntime: false }
    : { bundled, version: version ?? bundled, ...change }
}

/** Anything that keeps the distro off Bun leaves the connect as if Bun had not been offered. */
export async function deployWslTopodRuntime(
  input: Parameters<typeof deployTopodForHost>[0],
  { bundled, version, switchesRuntime, leavesBun }: WslTopodRuntimeChoice
): Promise<TopodDeployResult> {
  if (!switchesRuntime) {
    return deployTopod(input)
  }
  const forced = { ...input, force: input.force ?? ('live-terminals' as const) }
  if (leavesBun) {
    await noteLeavesBun(input, leavesBun)
    return deployTopod(forced)
  }
  const node = {
    ...input,
    preRead: undefined,
    admitRecord: (record: TopodActivationRecord, candidate: string): string | null =>
      record.active === bundled
        ? (input.admitRecord?.(record, candidate) ?? null)
        : 'This host’s server changed while Topo was connecting.'
  }
  try {
    const { result } = await deployTopodForHost({
      ...node,
      force: forced.force,
      sameVersionFencedByCaller: undefined
    })
    if (result.outcome !== 'installed-not-activated') {
      return result
    }
    console.warn(`[wsl-topod] Kept the Node server instead of ${version}: ${result.reason}`)
  } catch (error) {
    if (input.signal?.aborted) {
      throw error
    }
    failedMoves.add(input.conn.getTarget().id)
    console.warn(`[wsl-topod] Could not move to the Bun server ${version}:`, error)
  }
  return deployTopod(node)
}

/**
 * For a distro already on this app version's Bun server, where nothing is left to install: starts it
 * if it stopped, or its Node partner once it kept failing. Null for any other connect.
 */
export async function wakeWslBunServer(
  slot: TopodSlotOptions,
  { id, label }: WslTopodHostTarget,
  { bundled, version }: WslTopodRuntimeChoice,
  active: string | null
): Promise<{ deployed: TopodDeployResult; woken: true } | null> {
  if (version === bundled || active !== version) {
    return null
  }
  const brake = getManagedTopodCrashLoopBrake()
  if (brake.engaged(id)) {
    // It only counts here: WSL's own retry ladder decides when restarts end.
    brake.forget(id)
  }
  await wakeAlreadyActiveTopod(slot, { environmentId: id, hostLabel: label })
  const running = (await readTopodActivationRecord(slot)).active ?? version
  return { deployed: { outcome: 'already-active', fullVersion: running }, woken: true }
}
