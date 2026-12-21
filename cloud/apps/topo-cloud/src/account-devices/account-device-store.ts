import type { Row } from '@libsql/client'
import { newRecordId } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'

export const ACCOUNT_DEVICE_ONLINE_MS = 45_000
export const OFFER_REQUEST_LEASE_MS = 30_000
// A sealed offer carries a ten-minute Relay invite; past that the requester asks again.
export const OFFER_DELIVERY_MS = 10 * 60_000
// Hosts drop a revoked key's rows on their next poll; this keeps the list short.
export const REVOKED_KEY_WINDOW_MS = 30 * 24 * 60 * 60_000

export type AccountDeviceKind = 'desktop' | 'server' | 'mobile'

export type AccountDeviceDescriptor = {
  machineId: string
  kind: AccountDeviceKind
  label: string
  platform: string
  topoVersion: string
  devicePublicKey: string
  sealPublicKey: string
  host?: { publicKey: string; relayHostId: string }
}

export type AccountDevice = Omit<AccountDeviceDescriptor, 'host'> & {
  host: { publicKey: string; relayHostId: string } | null
  online: boolean
  createdAt: number
  lastSeenAt: number
  revokedAt: number | null
}

export type HostOfferRequest = {
  id: string
  requesterMachineId: string
  devicePublicKey: string
  sealPublicKey: string
}

export type DeliveredOffer = { requestId: string; hostMachineId: string; sealedOffer: string }

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)

function toDevice(row: Row, now: number): AccountDevice {
  const hostKey = text(row.host_public_key)
  const relayHostId = text(row.relay_host_id)
  const revokedAt = row.revoked_at === null ? null : Number(row.revoked_at)
  return {
    machineId: String(row.machine_id),
    kind: String(row.kind) as AccountDeviceKind,
    label: String(row.label),
    platform: String(row.platform),
    topoVersion: String(row.topo_version),
    devicePublicKey: String(row.device_public_key),
    sealPublicKey: String(row.seal_public_key),
    host: hostKey && relayHostId ? { publicKey: hostKey, relayHostId } : null,
    online: revokedAt === null && now - Number(row.last_seen_at) <= ACCOUNT_DEVICE_ONLINE_MS,
    createdAt: Number(row.created_at),
    lastSeenAt: Number(row.last_seen_at),
    revokedAt
  }
}

/** A poll from a device that signed in again lifts an earlier revoke: signing in is the consent. */
export async function upsertDevice(
  userId: string,
  device: AccountDeviceDescriptor,
  now = Date.now()
): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO account_devices (user_id, machine_id, kind, label, platform, topo_version,
            device_public_key, seal_public_key, host_public_key, relay_host_id, created_at, last_seen_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (user_id, machine_id) DO UPDATE SET kind = excluded.kind, label = excluded.label,
            platform = excluded.platform, topo_version = excluded.topo_version,
            device_public_key = excluded.device_public_key, seal_public_key = excluded.seal_public_key,
            host_public_key = excluded.host_public_key, relay_host_id = excluded.relay_host_id,
            last_seen_at = excluded.last_seen_at, revoked_at = NULL`,
    args: [
      userId,
      device.machineId,
      device.kind,
      device.label,
      device.platform,
      device.topoVersion,
      device.devicePublicKey,
      device.sealPublicKey,
      device.host?.publicKey ?? null,
      device.host?.relayHostId ?? null,
      now,
      now
    ]
  })
}

export async function touchDevice(userId: string, machineId: string, now = Date.now()): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: 'UPDATE account_devices SET last_seen_at = ? WHERE user_id = ? AND machine_id = ? AND revoked_at IS NULL',
    args: [now, userId, machineId]
  })
}

export async function listDevices(userId: string, now = Date.now()): Promise<AccountDevice[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: 'SELECT * FROM account_devices WHERE user_id = ? ORDER BY last_seen_at DESC',
      args: [userId]
    })
  ).rows
  return rows.map((row) => toDevice(row, now))
}

export async function findDevice(
  userId: string,
  machineId: string,
  now = Date.now()
): Promise<AccountDevice | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM account_devices WHERE user_id = ? AND machine_id = ?',
      args: [userId, machineId]
    })
  ).rows[0]
  return row ? toDevice(row, now) : null
}

/** Devices revoked lately: hosts drop the rows they admitted for them. */
export async function recentlyRevoked(
  userId: string,
  now = Date.now()
): Promise<{ keys: string[]; machineIds: string[] }> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: `SELECT machine_id, device_public_key FROM account_devices
            WHERE user_id = ? AND revoked_at IS NOT NULL AND revoked_at > ?`,
      args: [userId, now - REVOKED_KEY_WINDOW_MS]
    })
  ).rows
  return {
    keys: rows.map((row) => String(row.device_public_key)),
    machineIds: rows.map((row) => String(row.machine_id))
  }
}

/** Revokes the device and signs it out, so it can't poll its way back without a new sign-in. */
export async function revokeDevice(userId: string, machineId: string, now = Date.now()): Promise<void> {
  const db = await getDatabase()
  await db.batch(
    [
      {
        sql: 'UPDATE account_devices SET revoked_at = COALESCE(revoked_at, ?) WHERE user_id = ? AND machine_id = ?',
        args: [now, userId, machineId]
      },
      {
        sql: `DELETE FROM access_tokens WHERE session_id IN
                (SELECT id FROM desktop_sessions WHERE user_id = ? AND machine_id = ? AND revoked_at IS NULL)`,
        args: [userId, machineId]
      },
      {
        sql: `DELETE FROM connector_tokens WHERE session_id IN
                (SELECT id FROM desktop_sessions WHERE user_id = ? AND machine_id = ? AND revoked_at IS NULL)`,
        args: [userId, machineId]
      },
      {
        sql: `UPDATE desktop_sessions SET revoked_at = ?
              WHERE user_id = ? AND machine_id = ? AND revoked_at IS NULL`,
        args: [now, userId, machineId]
      },
      {
        sql: `UPDATE account_device_offer_requests SET completed_at = ?, error = 'device_revoked'
              WHERE user_id = ? AND (requester_machine_id = ? OR host_machine_id = ?) AND completed_at IS NULL`,
        args: [now, userId, machineId, machineId]
      }
    ],
    'write'
  )
}

/** One open request per requester and host: asking again while one is pending reuses it. */
export async function requestOffer(
  userId: string,
  host: AccountDevice,
  requester: AccountDevice,
  now = Date.now()
): Promise<string> {
  const db = await getDatabase()
  const pending = (
    await db.execute({
      sql: `SELECT id FROM account_device_offer_requests
            WHERE user_id = ? AND host_machine_id = ? AND requester_machine_id = ?
              AND device_public_key = ? AND completed_at IS NULL`,
      args: [userId, host.machineId, requester.machineId, requester.devicePublicKey]
    })
  ).rows[0]
  if (pending) {
    return String(pending.id)
  }
  const id = newRecordId('ado')
  await db.execute({
    sql: `INSERT INTO account_device_offer_requests (id, user_id, host_machine_id, requester_machine_id,
            device_public_key, seal_public_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [
      id,
      userId,
      host.machineId,
      requester.machineId,
      requester.devicePublicKey,
      requester.sealPublicKey,
      now
    ]
  })
  return id
}

export async function leaseOfferRequests(
  userId: string,
  hostMachineId: string,
  now = Date.now()
): Promise<HostOfferRequest[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: `SELECT r.* FROM account_device_offer_requests r
            JOIN account_devices d ON d.user_id = r.user_id AND d.machine_id = r.requester_machine_id
            WHERE r.user_id = ? AND r.host_machine_id = ? AND r.completed_at IS NULL
              AND d.revoked_at IS NULL AND (r.leased_at IS NULL OR r.leased_at <= ?)
            ORDER BY r.created_at LIMIT 32`,
      args: [userId, hostMachineId, now - OFFER_REQUEST_LEASE_MS]
    })
  ).rows
  const requests = rows.map((row) => ({
    id: String(row.id),
    requesterMachineId: String(row.requester_machine_id),
    devicePublicKey: String(row.device_public_key),
    sealPublicKey: String(row.seal_public_key)
  }))
  if (requests.length > 0) {
    await db.batch(
      requests.map((request) => ({
        sql: 'UPDATE account_device_offer_requests SET leased_at = ? WHERE id = ?',
        args: [now, request.id]
      })),
      'write'
    )
  }
  return requests
}

export type OfferResult =
  | { requestId: string; ok: true; sealedOffer: string }
  | { requestId: string; ok: false; error: string }

/** Only the host a request was addressed to can answer it. */
export async function recordOfferResults(
  userId: string,
  hostMachineId: string,
  results: readonly OfferResult[],
  now = Date.now()
): Promise<void> {
  if (results.length === 0) {
    return
  }
  const db = await getDatabase()
  await db.batch(
    results.map((result) => ({
      sql: `UPDATE account_device_offer_requests SET completed_at = ?, sealed_offer = ?, error = ?
            WHERE id = ? AND user_id = ? AND host_machine_id = ? AND completed_at IS NULL`,
      args: [
        now,
        result.ok ? result.sealedOffer : null,
        result.ok ? null : result.error,
        result.requestId,
        userId,
        hostMachineId
      ]
    })),
    'write'
  )
}

/** Offers answered for this requester lately, still under the key it holds now. */
export async function deliveredOffers(
  userId: string,
  requester: AccountDevice,
  now = Date.now()
): Promise<DeliveredOffer[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: `SELECT id, host_machine_id, sealed_offer FROM account_device_offer_requests
            WHERE user_id = ? AND requester_machine_id = ? AND device_public_key = ?
              AND sealed_offer IS NOT NULL AND completed_at > ?
            ORDER BY completed_at DESC`,
      args: [userId, requester.machineId, requester.devicePublicKey, now - OFFER_DELIVERY_MS]
    })
  ).rows
  return rows.map((row) => ({
    requestId: String(row.id),
    hostMachineId: String(row.host_machine_id),
    sealedOffer: String(row.sealed_offer)
  }))
}
