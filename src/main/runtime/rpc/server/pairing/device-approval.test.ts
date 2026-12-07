import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEVICE_APPROVAL_TTL_MS,
  normalizeDeviceApprovalCode
} from '../../../../../shared/remote-runtime/pairing/device-approval-contract'
import {
  DeviceApprovalError,
  approvedRow,
  deviceApprovalRefusalError,
  deviceApprovalRefusalOf,
  findPendingApprovalRow,
  mintDeviceApprovalCode,
  needsApprovalRequest,
  pendingDeviceApprovals,
  staleUnapprovedDevices,
  validDeviceApproval,
  withApprovalRequest,
  DEVICE_APPROVAL_RECORD_RETENTION_MS
} from './device-approval'
import { DeviceRegistry } from './device-registry'
import { readDeviceApprovalPolicy, writeDeviceApprovalPolicy } from './device-approval-policy-store'
import type { DeviceEntry } from './device-entry'
import { normalizeLoadedDeviceRow } from './device-registry-row-validation'

const NOW = 1_800_000_000_000

function row(overrides: Partial<DeviceEntry> = {}): DeviceEntry {
  return {
    deviceId: 'device-1',
    name: 'Laptop',
    token: 'token-1',
    scope: 'runtime',
    pairedAt: NOW - 1000,
    lastSeenAt: 0,
    ...overrides
  }
}

function tempUserData(): string {
  return mkdtempSync(join(tmpdir(), 'topo-device-approval-'))
}

describe('device approval rules', () => {
  it('mints readable XXXX-XXXX codes from the unambiguous alphabet and avoids taken ones', () => {
    const code = mintDeviceApprovalCode(new Set())
    expect(code).toMatch(/^[A-HJKMNP-TV-Z2-9]{4}-[A-HJKMNP-TV-Z2-9]{4}$/)
    let calls = 0
    // First draw collides with the taken code, second draw differs.
    const taken = mintDeviceApprovalCode(new Set(), () => 0)
    const next = mintDeviceApprovalCode(new Set([taken]), () => (calls++ < 8 ? 0 : 1))
    expect(next).not.toBe(taken)
  })

  it('normalizes typed codes regardless of case and separators', () => {
    expect(normalizeDeviceApprovalCode('k7qm 2xfd')).toBe('K7QM-2XFD')
    expect(normalizeDeviceApprovalCode('K7QM-2XFD')).toBe('K7QM-2XFD')
  })

  it('asks only first sign-ins of pairing credentials, never forks or relayed phones', () => {
    expect(needsApprovalRequest(row())).toBe(true)
    expect(needsApprovalRequest(row({ lastSeenAt: NOW }))).toBe(false)
    expect(needsApprovalRequest(row({ parentDeviceId: 'desktop' }))).toBe(false)
    expect(needsApprovalRequest(row({ forkedFrom: 'device-0' }))).toBe(false)
  })

  it('refuses a pending row, then reports it expired after ten minutes', () => {
    const pending = withApprovalRequest(row(), [], NOW)
    expect(deviceApprovalRefusalOf(pending, NOW + 1)).toMatchObject({ state: 'pending' })
    expect(deviceApprovalRefusalOf(pending, NOW + DEVICE_APPROVAL_TTL_MS)).toMatchObject({
      state: 'expired'
    })
    expect(deviceApprovalRefusalOf(row(), NOW)).toBeNull()
    const error = deviceApprovalRefusalError(deviceApprovalRefusalOf(pending, NOW)!)
    expect(error).toMatchObject({
      code: 'device_approval_pending',
      data: { approvalCode: pending.approval!.code }
    })
  })

  it('finds a waiting row by code and refuses expired or denied ones', () => {
    const pending = withApprovalRequest(row(), [], NOW)
    const code = pending.approval!.code
    expect(findPendingApprovalRow([pending], code.toLowerCase(), NOW).deviceId).toBe('device-1')
    expect(() => findPendingApprovalRow([pending], 'AAAA-AAAA', NOW)).toThrow(
      new DeviceApprovalError('approval_not_found')
    )
    expect(() => findPendingApprovalRow([pending], code, NOW + DEVICE_APPROVAL_TTL_MS)).toThrow(
      new DeviceApprovalError('approval_expired')
    )
    const denied = { ...pending, approval: { ...pending.approval!, state: 'denied' as const } }
    expect(() => findPendingApprovalRow([denied], code, NOW)).toThrow(
      new DeviceApprovalError('approval_denied')
    )
  })

  it('approval clears the hold and restarts the pairing-code exchange window', () => {
    const pending = withApprovalRequest(row({ ticket: true, ticketFirstSeenAt: NOW }), [], NOW)
    const approved = approvedRow(pending, NOW + 60_000)
    expect(approved.approval).toBeUndefined()
    expect(approved.ticketFirstSeenAt).toBe(NOW + 60_000)
  })

  it('lists only live requests and retires unapproved rows after the retention window', () => {
    const pending = withApprovalRequest(row(), [], NOW)
    const expired = withApprovalRequest(
      row({ deviceId: 'device-2' }),
      [],
      NOW - DEVICE_APPROVAL_TTL_MS
    )
    expect(pendingDeviceApprovals([pending, expired, row({ deviceId: 'x' })], NOW)).toEqual([
      expect.objectContaining({ deviceId: 'device-1', approvalCode: pending.approval!.code })
    ])
    expect(
      staleUnapprovedDevices([pending, expired], NOW + DEVICE_APPROVAL_RECORD_RETENTION_MS)
    ).toEqual([expired])
  })

  it('fails closed on an unreadable approval loaded from disk', () => {
    expect(validDeviceApproval(undefined)).toBeUndefined()
    expect(validDeviceApproval({ state: 'approved' })).toMatchObject({ state: 'denied' })
    const loaded = normalizeLoadedDeviceRow({ ...row(), approval: 'garbage' })
    expect(deviceApprovalRefusalOf(loaded!, NOW)?.state).toBe('denied')
  })
})

describe('DeviceRegistry approval requests', () => {
  it('lets a new device straight in when approval is off (the default)', () => {
    const userDataPath = tempUserData()
    expect(readDeviceApprovalPolicy(userDataPath)).toEqual({ requireApproval: false })
    const registry = new DeviceRegistry(userDataPath)
    const offer = registry.addDevice('Phone', 'mobile')
    registry.updateLastSeen(offer.deviceId)
    expect(registry.getDevice(offer.deviceId)?.approval).toBeUndefined()
  })

  it('holds a first sign-in for approval when the persisted policy requires it', () => {
    const userDataPath = tempUserData()
    writeDeviceApprovalPolicy(userDataPath, { requireApproval: true })
    const registry = new DeviceRegistry(userDataPath)
    const offer = registry.addDevice('Phone', 'mobile')
    registry.updateLastSeen(offer.deviceId)
    const held = registry.getDevice(offer.deviceId)!
    expect(held.approval).toMatchObject({ state: 'pending' })
    // Later sightings neither re-mint the code nor clear the hold.
    registry.updateLastSeen(offer.deviceId)
    expect(registry.getDevice(offer.deviceId)?.approval?.code).toBe(held.approval!.code)
    // The hold survives a restart.
    expect(new DeviceRegistry(userDataPath).getDevice(offer.deviceId)?.approval).toEqual(
      held.approval
    )
  })

  it('never holds devices that paired before the switch was turned on', () => {
    let requireApproval = false
    const registry = new DeviceRegistry(tempUserData(), () => requireApproval)
    const paired = registry.addDevice('Old phone', 'mobile')
    registry.updateLastSeen(paired.deviceId)
    requireApproval = true
    registry.updateLastSeen(paired.deviceId)
    expect(registry.getDevice(paired.deviceId)?.approval).toBeUndefined()
  })

  it('approves durably and denies so the device stays out', () => {
    const userDataPath = tempUserData()
    const registry = new DeviceRegistry(userDataPath, () => true)
    const first = registry.addDevice('Laptop', 'runtime')
    const second = registry.addDevice('Tablet', 'runtime')
    registry.updateLastSeen(first.deviceId)
    registry.updateLastSeen(second.deviceId)
    const firstCode = registry.getDevice(first.deviceId)!.approval!.code
    const secondCode = registry.getDevice(second.deviceId)!.approval!.code

    registry.decideDeviceApproval(firstCode, 'approve')
    registry.decideDeviceApproval(secondCode, 'deny')

    const reloaded = new DeviceRegistry(userDataPath, () => true)
    expect(reloaded.getDevice(first.deviceId)?.approval).toBeUndefined()
    expect(reloaded.getDevice(second.deviceId)?.approval?.state).toBe('denied')
    expect(() => reloaded.decideDeviceApproval(secondCode, 'approve')).toThrow(
      new DeviceApprovalError('approval_denied')
    )
  })
})
