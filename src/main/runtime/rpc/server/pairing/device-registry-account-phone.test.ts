// The account's phone pairs through a pairing row of its own: never re-shown as a QR code, trusted
// without an approval, and its earlier asks' rows superseded.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { removeTreeSync } from '../../../../../shared/file-write/windows-transient-lock-removal'
import { needsApprovalRequest } from './device-approval'
import { DeviceRegistry } from './device-registry'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'topo-device-registry-account-phone-'))
})

afterEach(() => {
  removeTreeSync(dir)
})

const ASK = { machineId: 'machine_phone_0123456789', name: 'Phone', offerTtlMs: 600_000 }

it('keeps an account phone row out of the QR offers and out of approval', () => {
  const registry = new DeviceRegistry(dir)
  const { device, superseded } = registry.admitAccountPhone(ASK)
  expect(superseded).toEqual([])
  expect(device.accountDevice).toEqual({ machineId: ASK.machineId })
  expect(registry.getSessionToken(device.deviceId)).toBe(device.token)
  expect(registry.listPendingDevices('mobile')).toEqual([])
  expect(registry.getPendingDevice('mobile', ASK.offerTtlMs)).toBeNull()
  expect(needsApprovalRequest(registry.getDevice(device.deviceId)!)).toBe(false)
  expect(new DeviceRegistry(dir).getDevice(device.deviceId)?.accountDevice).toEqual({
    machineId: ASK.machineId
  })
})

it('supersedes the rows an earlier ask left', () => {
  const registry = new DeviceRegistry(dir)
  const first = registry.admitAccountPhone(ASK).device
  const second = registry.admitAccountPhone(ASK)
  expect(second.superseded.map((row) => row.deviceId)).toEqual([first.deviceId])
  expect(second.device.deviceId).not.toBe(first.deviceId)
})
