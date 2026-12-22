import type { RuntimeAccessMode } from '../../../../../shared/remote-runtime/pairing/runtime-access-mode'
import { runtimeAccessOf, type DeviceEntry } from './device-entry'
import { callerScopeOf, devicePrincipalOf } from './device-principal'
import type {
  LimitedPairedAccess,
  PairedRepoView,
  PrivateFolderScope,
  RpcCallerScope
} from '../../callers/rpc-caller-scope'

function ancestorsOf(device: DeviceEntry, devices: readonly DeviceEntry[]): DeviceEntry[] {
  const chain: DeviceEntry[] = []
  const seen = new Set<string>()
  let current: DeviceEntry | undefined = device
  while (current && !seen.has(current.deviceId)) {
    seen.add(current.deviceId)
    chain.push(current)
    const parentId: string | undefined = current.parentDeviceId ?? current.forkedFrom
    current = parentId ? devices.find((candidate) => candidate.deviceId === parentId) : undefined
  }
  return chain
}

/** The row and every installation forked from it or phone relayed through it. */
export function descendantDeviceIds(devices: readonly DeviceEntry[], rootId: string): string[] {
  return devices
    .filter((device) => ancestorsOf(device, devices).some((row) => row.deviceId === rootId))
    .map((device) => device.deviceId)
}

export function withRuntimeAccess(
  devices: readonly DeviceEntry[],
  deviceId: string,
  access: RuntimeAccessMode
): DeviceEntry[] | null {
  if (devices.find((device) => device.deviceId === deviceId)?.scope !== 'runtime') {
    return null
  }
  const affected = new Set(descendantDeviceIds(devices, deviceId))
  return devices.map((device) => {
    if (!affected.has(device.deviceId)) {
      return device
    }
    const { access: _previous, ...rest } = device
    return access === 'limited' ? { ...rest, access } : rest
  })
}

/** Rescopes a pairing and everything forked from it; undefined shows every repo again. */
export function withVisibleRepoIds(
  devices: readonly DeviceEntry[],
  deviceId: string,
  repoIds: readonly string[] | undefined
): DeviceEntry[] | null {
  if (devices.find((device) => device.deviceId === deviceId)?.scope !== 'runtime') {
    return null
  }
  const affected = new Set(descendantDeviceIds(devices, deviceId))
  return devices.map((device) => {
    if (!affected.has(device.deviceId)) {
      return device
    }
    const { visibleRepoIds: _previous, ...rest } = device
    return repoIds?.length ? { ...rest, visibleRepoIds: [...repoIds] } : rest
  })
}

// Any limited ancestor limits the row: forks and relayed phones never outrank their pairing.
export function effectiveRuntimeAccess(
  device: DeviceEntry,
  devices: readonly DeviceEntry[]
): RuntimeAccessMode {
  return ancestorsOf(device, devices).some((row) => runtimeAccessOf(row) === 'limited')
    ? 'limited'
    : 'full'
}

/** Device ids whose created workspaces this caller owns: one pairing's installations share a fingerprint. */
export function workspaceOwnerDeviceIds(
  device: DeviceEntry,
  devices: readonly DeviceEntry[]
): string[] {
  // A phone acts for the desktop that relays it, as workspace creator provenance records.
  const actor =
    (device.parentDeviceId &&
      devices.find((candidate) => candidate.deviceId === device.parentDeviceId)) ||
    device
  const fingerprint = devicePrincipalOf(actor).callerFingerprint
  return devices
    .filter(
      (candidate) =>
        candidate.parentDeviceId === undefined &&
        devicePrincipalOf(candidate).callerFingerprint === fingerprint
    )
    .map((candidate) => candidate.deviceId)
}

export function limitedPairedAccessOf(
  device: DeviceEntry,
  devices: readonly DeviceEntry[]
): LimitedPairedAccess | undefined {
  return effectiveRuntimeAccess(device, devices) === 'limited'
    ? { ownerDeviceIds: workspaceOwnerDeviceIds(device, devices) }
    : undefined
}

export function pairedCallerScopeOf(
  device: DeviceEntry,
  devices: readonly DeviceEntry[] = [device],
  hasUpgradeOrigin = false
): RpcCallerScope {
  return callerScopeOf(
    device,
    hasUpgradeOrigin,
    limitedPairedAccessOf(device, devices),
    pairedRepoViewOf(device, devices),
    pairedPrivateFolderOf(device, devices)
  )
}

/** A private folder anywhere in the row's lineage holds it there: forks and phones never widen it. */
export function pairedPrivateFolderOf(
  device: DeviceEntry,
  devices: readonly DeviceEntry[]
): PrivateFolderScope | undefined {
  return ancestorsOf(device, devices).find((row) => row.privateFolder !== undefined)?.privateFolder
}

/** The nearest pairing in the row's lineage that names its repos; forks and phones never widen it. */
export function pairedRepoViewOf(
  device: DeviceEntry,
  devices: readonly DeviceEntry[]
): PairedRepoView | undefined {
  const named = ancestorsOf(device, devices).find((row) => row.visibleRepoIds !== undefined)
  return named?.visibleRepoIds ? { repoIds: named.visibleRepoIds } : undefined
}
