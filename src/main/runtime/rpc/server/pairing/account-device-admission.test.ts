import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { planAccountDeviceAdmission } from './account-device-admission'
import type { DeviceEntry } from './device-entry'

const key = () => randomBytes(32).toString('base64')
const ask = (overrides: Partial<Parameters<typeof planAccountDeviceAdmission>[1]> = {}) => ({
  machineId: 'machine_laptop_0123456789',
  devicePublicKeyB64: key(),
  name: 'Laptop',
  scope: 'runtime' as const,
  ...overrides
})

describe('planAccountDeviceAdmission', () => {
  it('admits a new machine as a paired keyed row reached over Relay', () => {
    const plan = planAccountDeviceAdmission([], ask(), 1_000)
    expect(plan.nextDevices).toEqual([plan.device])
    expect(plan.device).toMatchObject({
      scope: 'runtime',
      credentialKind: 'device-key',
      pairingReach: 'relay',
      accountDevice: { machineId: 'machine_laptop_0123456789' },
      pairedAt: 1_000,
      lastSeenAt: 1_000
    })
    expect(plan.superseded).toEqual([])
  })

  it('reuses the row of the same machine and key, renaming it', () => {
    const first = ask()
    const admitted = planAccountDeviceAdmission([], first, 1_000)
    const again = planAccountDeviceAdmission(
      admitted.nextDevices,
      { ...first, name: 'Work laptop' },
      2_000
    )
    expect(again.nextDevices).toHaveLength(1)
    expect(again.device.deviceId).toBe(admitted.device.deviceId)
    expect(again.device.name).toBe('Work laptop')
  })

  it('supersedes a reinstalled machine’s row under its old key', () => {
    const old = planAccountDeviceAdmission([], ask(), 1_000)
    const reinstalled = planAccountDeviceAdmission(old.nextDevices, ask(), 2_000)
    expect(reinstalled.device.deviceId).not.toBe(old.device.deviceId)
    expect(reinstalled.superseded).toEqual([old.device])
  })

  it('refuses a key another row signs in with', () => {
    const shared = key()
    const phone: DeviceEntry = {
      deviceId: 'phone',
      name: 'Phone',
      scope: 'mobile',
      credentialKind: 'device-key',
      devicePublicKeyB64: shared,
      pairedAt: 1,
      lastSeenAt: 1
    }
    expect(() =>
      planAccountDeviceAdmission([phone], ask({ devicePublicKeyB64: shared }), 1_000)
    ).toThrow('device_key_in_use')
  })
})
