// Devices signed in to this host's own Topo account get a keyed row here with no pairing step: Topo
// Cloud vouches that the key is the account's, and each signs in with it over Relay. One row per
// machine: a reinstalled machine's new key replaces its old row.
import { randomUUID } from 'node:crypto'
import type { DeviceEntry } from './device-entry'

export type AccountDeviceAsk = {
  machineId: string
  devicePublicKeyB64: string
  name: string
  scope: 'runtime' | 'mobile'
}

export type AccountDeviceAdmission = {
  nextDevices: DeviceEntry[]
  device: DeviceEntry
  /** The machine's rows under an older key or scope, which the caller revokes. */
  superseded: DeviceEntry[]
}

export class AccountDeviceAdmissionError extends Error {
  constructor(readonly code: 'device_key_in_use') {
    super(code)
  }
}

export function planAccountDeviceAdmission(
  devices: readonly DeviceEntry[],
  ask: AccountDeviceAsk,
  now: number
): AccountDeviceAdmission {
  const mine = devices.filter((device) => device.accountDevice?.machineId === ask.machineId)
  const current = mine.find(
    (device) =>
      device.devicePublicKeyB64 === ask.devicePublicKeyB64 &&
      device.scope === ask.scope &&
      device.credentialKind === 'device-key'
  )
  const superseded = mine.filter((device) => device !== current)
  // A key another row signs in with would merge two identities.
  if (
    devices.some(
      (device) =>
        device.devicePublicKeyB64 === ask.devicePublicKeyB64 &&
        device.accountDevice?.machineId !== ask.machineId
    )
  ) {
    throw new AccountDeviceAdmissionError('device_key_in_use')
  }
  if (current) {
    const renamed = current.name === ask.name ? current : { ...current, name: ask.name }
    return {
      nextDevices: devices.map((device) => (device === current ? renamed : device)),
      device: renamed,
      superseded
    }
  }
  const device: DeviceEntry = {
    deviceId: randomUUID(),
    name: ask.name,
    scope: ask.scope,
    pairingReach: 'relay',
    credentialKind: 'device-key',
    devicePublicKeyB64: ask.devicePublicKeyB64,
    accountDevice: { machineId: ask.machineId },
    pairedAt: now,
    // Non-zero: an admitted row is paired, never a pending offer or an approval request.
    lastSeenAt: now
  }
  return { nextDevices: [...devices, device], device, superseded }
}
