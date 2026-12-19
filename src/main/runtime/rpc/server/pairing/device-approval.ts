import { randomInt } from 'node:crypto'
import {
  DEVICE_APPROVAL_CODE_ALPHABET,
  DEVICE_APPROVAL_DENIED_CODE,
  DEVICE_APPROVAL_EXPIRED_CODE,
  DEVICE_APPROVAL_PENDING_CODE,
  DEVICE_APPROVAL_TTL_MS,
  type DeviceApprovalDecisionErrorCode,
  deviceApprovalRefusalMessage,
  formatDeviceApprovalCode,
  normalizeDeviceApprovalCode,
  type DeviceApprovalRefusal,
  type DeviceApprovalRequest
} from '../../../../../shared/remote-runtime/pairing/device-approval-contract'
import { isRecord } from '../../../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import type { DeviceEntry } from './device-entry'

/** Approved rows carry no approval at all; only waiting and refused ones do. */
export type DeviceApproval = {
  state: 'pending' | 'denied'
  code: string
  requestedAt: number
  expiresAt: number
}

// Unapproved rows linger this long after their request ends so the device can learn why.
export const DEVICE_APPROVAL_RECORD_RETENTION_MS = 24 * 60 * 60_000

export class DeviceApprovalError extends Error {
  constructor(readonly code: DeviceApprovalDecisionErrorCode) {
    super(code)
  }
}

/** Only a first sign-in with a pairing credential asks; forks and relayed phones inherit their parent,
 *  and the owner's own signed-in devices are trusted by their account. */
export function needsApprovalRequest(device: DeviceEntry): boolean {
  return (
    device.lastSeenAt === 0 &&
    device.accountDevice === undefined &&
    device.approval === undefined &&
    device.parentDeviceId === undefined &&
    device.forkedFrom === undefined
  )
}

export function mintDeviceApprovalCode(
  taken: ReadonlySet<string>,
  pick: (max: number) => number = randomInt
): string {
  for (;;) {
    let raw = ''
    for (let index = 0; index < 8; index++) {
      raw += DEVICE_APPROVAL_CODE_ALPHABET[pick(DEVICE_APPROVAL_CODE_ALPHABET.length)]
    }
    const code = formatDeviceApprovalCode(raw)
    if (!taken.has(code)) {
      return code
    }
  }
}

export function withApprovalRequest(
  device: DeviceEntry,
  devices: readonly DeviceEntry[],
  now: number
): DeviceEntry {
  const taken = new Set(devices.flatMap((d) => (d.approval ? [d.approval.code] : [])))
  return {
    ...device,
    approval: {
      state: 'pending',
      code: mintDeviceApprovalCode(taken),
      requestedAt: now,
      expiresAt: now + DEVICE_APPROVAL_TTL_MS
    }
  }
}

export function deviceApprovalRefusalOf(
  device: DeviceEntry,
  now: number
): DeviceApprovalRefusal | null {
  const { approval } = device
  if (!approval) {
    return null
  }
  const state =
    approval.state === 'denied' ? 'denied' : approval.expiresAt <= now ? 'expired' : 'pending'
  return { state, approvalCode: approval.code, expiresAt: approval.expiresAt }
}

export function deviceApprovalRefusalError(refusal: DeviceApprovalRefusal): {
  code: string
  message: string
  data: { approvalCode: string; expiresAt: number }
} {
  const code =
    refusal.state === 'denied'
      ? DEVICE_APPROVAL_DENIED_CODE
      : refusal.state === 'expired'
        ? DEVICE_APPROVAL_EXPIRED_CODE
        : DEVICE_APPROVAL_PENDING_CODE
  return {
    code,
    message: deviceApprovalRefusalMessage(refusal),
    data: { approvalCode: refusal.approvalCode, expiresAt: refusal.expiresAt }
  }
}

export function pendingDeviceApprovals(
  devices: readonly DeviceEntry[],
  now: number
): DeviceApprovalRequest[] {
  return devices
    .filter((device) => deviceApprovalRefusalOf(device, now)?.state === 'pending')
    .map((device) => ({
      deviceId: device.deviceId,
      name: device.name,
      scope: device.scope,
      approvalCode: device.approval!.code,
      requestedAt: device.approval!.requestedAt,
      expiresAt: device.approval!.expiresAt
    }))
    .sort((a, b) => a.requestedAt - b.requestedAt)
}

export function staleUnapprovedDevices(
  devices: readonly DeviceEntry[],
  now: number
): DeviceEntry[] {
  return devices.filter(
    (device) =>
      device.approval !== undefined &&
      device.approval.expiresAt + DEVICE_APPROVAL_RECORD_RETENTION_MS <= now
  )
}

/** The waiting row a typed code names; refused when it already expired or was denied. */
export function findPendingApprovalRow(
  devices: readonly DeviceEntry[],
  code: string,
  now: number
): DeviceEntry {
  const normalized = normalizeDeviceApprovalCode(code)
  const row = devices.find((device) => device.approval?.code === normalized)
  const refusal = row ? deviceApprovalRefusalOf(row, now) : null
  if (!row || !refusal) {
    throw new DeviceApprovalError('approval_not_found')
  }
  if (refusal.state !== 'pending') {
    throw new DeviceApprovalError(
      refusal.state === 'denied' ? 'approval_denied' : 'approval_expired'
    )
  }
  return row
}

export function approvedRow(device: DeviceEntry, now: number): DeviceEntry {
  const { approval: _approval, ...rest } = device
  // Restart the pairing-code exchange window, which the wait may have used up.
  return device.ticket === true ? { ...rest, ticketFirstSeenAt: now } : rest
}

export function deniedRow(device: DeviceEntry): DeviceEntry {
  return device.approval ? { ...device, approval: { ...device.approval, state: 'denied' } } : device
}

/** A present but unreadable approval fails closed as denied, never as approved. */
export function validDeviceApproval(value: unknown): DeviceApproval | undefined {
  if (value === undefined) {
    return undefined
  }
  if (
    isRecord(value) &&
    (value.state === 'pending' || value.state === 'denied') &&
    typeof value.code === 'string' &&
    typeof value.requestedAt === 'number' &&
    Number.isFinite(value.requestedAt) &&
    typeof value.expiresAt === 'number' &&
    Number.isFinite(value.expiresAt)
  ) {
    return {
      state: value.state,
      code: value.code,
      requestedAt: value.requestedAt,
      expiresAt: value.expiresAt
    }
  }
  return { state: 'denied', code: '', requestedAt: 0, expiresAt: 0 }
}
