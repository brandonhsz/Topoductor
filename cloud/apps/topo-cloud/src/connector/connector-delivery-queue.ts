// Each host's queue of deliveries: what any source (webhooks now; GitHub, Slack, Linear later)
// hands a machine through its poll. Leased on hand-out, resent under the same id until the machine
// says it received it, kept until it says done, and expired when no machine took it in time.
import {
  CONNECTOR_LIMITS,
  ConnectorDeliverySchema,
  type ConnectorAcksRequest,
  type ConnectorDelivery,
  type ConnectorDeliveryResult,
  type ConnectorInboxConversation
} from '@topo-cloud/connector-contract'
import type { Row } from '@libsql/client'
import { getDatabase } from '../database/topo-cloud-database'
import { deliveryOrigin, type DeliveryOriginKind } from './connector-delivery-origins'
import type { HostHello } from './connector-hosts'
import { wakeConnectorHosts } from './connector-wake'

type DeliveryKind = ConnectorDelivery['kind']

/** A delivery to enqueue: its wire fields beside the queue's own (who takes it, what it needs). */
export type DeliveryDraft = {
  userId: string
  machineId: string
  deliveryId: string
  kind: DeliveryKind
  conversation: ConnectorInboxConversation
  expiresAt: number
  /** The kind's own wire fields, e.g. a trigger's automationId, triggerId, botId and event. */
  fields: Record<string, unknown>
  /** Machine features its hello must list (e.g. ['trigger', 'webhook']), or it waits. */
  requiresFeatures: string[]
  /** A conversation source its hello must list in `sources`; null for one that needs none. */
  requiresSource: string | null
  /** What to tell when the machine receives, settles or never takes it. */
  origin?: { kind: DeliveryOriginKind; id: string }
}

/** How a delivery ended: the machine's done result, or the queue's own. */
export type DeliverySettlement =
  | ConnectorDeliveryResult
  | { outcome: 'lapsed' }
  | { outcome: 'cancelled' }

// Past its deadline, a delivery a machine received but never settled is dropped after this.
const RECEIVED_LAPSE_MS = 24 * 60 * 60 * 1000
// A delivery goes out only with this much more than the machine's minimum left, for the trip.
const SEND_MARGIN_MS = 5_000
const CANDIDATES_PER_POLL = 100

function wireDelivery(row: Row): ConnectorDelivery {
  return {
    deliveryId: String(row.delivery_id),
    seq: Number(row.seq),
    expiresAt: Number(row.expires_at),
    conversation: JSON.parse(String(row.conversation_json)),
    kind: String(row.kind),
    ...(JSON.parse(String(row.payload_json)) as Record<string, unknown>)
  } as ConnectorDelivery
}

/**
 * Queues one delivery for a host; false when that id is already queued for it. Throws when the
 * draft isn't a delivery the contract allows, so no source can queue one a machine can't read.
 */
export async function enqueueDelivery(draft: DeliveryDraft, now = Date.now()): Promise<boolean> {
  const wire = {
    deliveryId: draft.deliveryId,
    seq: 0,
    expiresAt: draft.expiresAt,
    conversation: draft.conversation,
    kind: draft.kind,
    ...draft.fields
  }
  const parsed = ConnectorDeliverySchema.safeParse(wire)
  if (!parsed.success) {
    throw new Error(`not a ${draft.kind} delivery the contract allows: ${parsed.error.message}`)
  }
  const db = await getDatabase()
  const inserted = await db.execute({
    sql: `INSERT INTO connector_deliveries (delivery_id, user_id, machine_id, kind, conversation_json,
            payload_json, requires_features, requires_source, origin, origin_id, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_id, machine_id, delivery_id) DO NOTHING`,
    args: [
      draft.deliveryId,
      draft.userId,
      draft.machineId,
      draft.kind,
      JSON.stringify(draft.conversation),
      JSON.stringify(draft.fields),
      JSON.stringify(draft.requiresFeatures),
      draft.requiresSource,
      draft.origin?.kind ?? null,
      draft.origin?.id ?? null,
      now,
      draft.expiresAt
    ]
  })
  if (inserted.rowsAffected !== 1) {
    return false
  }
  await wakeConnectorHosts([{ userId: draft.userId, machineId: draft.machineId }])
  return true
}

async function tellOrigins(
  rows: Row[],
  settlement: (row: Row) => DeliverySettlement | null,
  now: number
) {
  for (const row of rows) {
    const origin = typeof row.origin === 'string' ? deliveryOrigin(row.origin) : null
    const settled = settlement(row)
    if (origin && typeof row.origin_id === 'string') {
      await (settled
        ? origin.settled(row.origin_id, settled, now)
        : origin.received?.(row.origin_id, now))
    }
  }
}

/** Settles what no machine can take any more: past its deadline unreceived, or received and long abandoned. */
export async function expireDeliveries(
  userId: string,
  machineId: string,
  now = Date.now()
): Promise<void> {
  const db = await getDatabase()
  const expired = await db.execute({
    sql: `UPDATE connector_deliveries SET settled_at = ?, outcome = 'expired'
          WHERE user_id = ? AND machine_id = ? AND settled_at IS NULL AND received_at IS NULL
            AND ((lease_count = 0 AND expires_at <= ?) OR (lease_count > 0 AND expires_at + ? <= ?))
          RETURNING origin, origin_id`,
    args: [now, userId, machineId, now, CONNECTOR_LIMITS.leasedExpiryGraceMs, now]
  })
  const lapsed = await db.execute({
    sql: `UPDATE connector_deliveries SET settled_at = ?, outcome = 'lapsed'
          WHERE user_id = ? AND machine_id = ? AND settled_at IS NULL AND received_at IS NOT NULL
            AND expires_at + ? <= ?
          RETURNING origin, origin_id`,
    args: [now, userId, machineId, RECEIVED_LAPSE_MS, now]
  })
  await tellOrigins(expired.rows, () => ({ outcome: 'expired' }), now)
  await tellOrigins(lapsed.rows, () => ({ outcome: 'lapsed' }), now)
}

/** Settles a queued delivery the cloud withdrew (e.g. a paused hook's call); a received one stays for its machine. */
export async function cancelDelivery(
  userId: string,
  machineId: string,
  deliveryId: string,
  now = Date.now()
): Promise<boolean> {
  const db = await getDatabase()
  const cancelled = await db.execute({
    sql: `UPDATE connector_deliveries SET settled_at = ?, outcome = 'cancelled'
          WHERE user_id = ? AND machine_id = ? AND delivery_id = ? AND settled_at IS NULL AND received_at IS NULL`,
    args: [now, userId, machineId, deliveryId]
  })
  return cancelled.rowsAffected === 1
}

function hostTakes(host: HostHello, row: Row): boolean {
  const features = JSON.parse(String(row.requires_features)) as string[]
  const source = typeof row.requires_source === 'string' ? row.requires_source : null
  return (
    features.every((feature) => host.features.includes(feature)) &&
    (source === null || host.sources.includes(source))
  )
}

/**
 * Leases the host's next deliveries, oldest first: unreceived, not leased now, with enough time left,
 * of kinds its hello takes; at most maxDeliveriesPerPoll and maxPollDeliveryBytes (one always goes).
 */
export async function leaseDeliveries(
  host: HostHello,
  now = Date.now()
): Promise<ConnectorDelivery[]> {
  await expireDeliveries(host.userId, host.machineId, now)
  const db = await getDatabase()
  const candidates = (
    await db.execute({
      sql: `SELECT * FROM connector_deliveries
            WHERE user_id = ? AND machine_id = ? AND settled_at IS NULL AND received_at IS NULL
              AND (leased_until IS NULL OR leased_until <= ?) AND expires_at > ?
            ORDER BY seq LIMIT ?`,
      args: [
        host.userId,
        host.machineId,
        now,
        now + CONNECTOR_LIMITS.minDeadlineLeftMs + SEND_MARGIN_MS,
        CANDIDATES_PER_POLL
      ]
    })
  ).rows.filter((row) => hostTakes(host, row))
  const picked: Row[] = []
  let bytes = 0
  for (const row of candidates) {
    const size = Buffer.byteLength(JSON.stringify(wireDelivery(row)))
    if (picked.length >= CONNECTOR_LIMITS.maxDeliveriesPerPoll) {
      break
    }
    if (picked.length > 0 && bytes + size > CONNECTOR_LIMITS.maxPollDeliveryBytes) {
      break
    }
    picked.push(row)
    bytes += size
  }
  if (picked.length === 0) {
    return []
  }
  // Conditional, so a concurrent poll (a retired client's) never takes the same lease.
  const leased = await db.execute({
    sql: `UPDATE connector_deliveries SET leased_until = ?, lease_count = lease_count + 1
          WHERE seq IN (${picked.map(() => '?').join(', ')}) AND settled_at IS NULL
            AND received_at IS NULL AND (leased_until IS NULL OR leased_until <= ?)
          RETURNING seq`,
    args: [now + CONNECTOR_LIMITS.leaseMs, ...picked.map((row) => Number(row.seq)), now]
  })
  const taken = new Set(leased.rows.map((row) => Number(row.seq)))
  return picked.filter((row) => taken.has(Number(row.seq))).map(wireDelivery)
}

/** Deliveries the host received but never settled, for the first poll after its hello. */
export async function unsettledDeliveries(
  userId: string,
  machineId: string
): Promise<{ deliveryId: string; conversation: ConnectorInboxConversation }[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: `SELECT delivery_id, conversation_json FROM connector_deliveries
            WHERE user_id = ? AND machine_id = ? AND received_at IS NOT NULL AND settled_at IS NULL
            ORDER BY seq`,
      args: [userId, machineId]
    })
  ).rows
  return rows.map((row) => ({
    deliveryId: String(row.delivery_id),
    conversation: JSON.parse(String(row.conversation_json)) as ConnectorInboxConversation
  }))
}

/** Applies a host's acks: received stops the resends, the first done settles. Unknown ids are ignored. */
export async function applyAcks(
  userId: string,
  machineId: string,
  acks: ConnectorAcksRequest['acks'],
  now = Date.now()
): Promise<void> {
  const db = await getDatabase()
  for (const ack of acks) {
    if (ack.step === 'received') {
      const received = await db.execute({
        sql: `UPDATE connector_deliveries SET received_at = ?
              WHERE user_id = ? AND machine_id = ? AND delivery_id = ? AND received_at IS NULL
                AND settled_at IS NULL
              RETURNING origin, origin_id`,
        args: [now, userId, machineId, ack.deliveryId]
      })
      await tellOrigins(received.rows, () => null, now)
      continue
    }
    const done = await db.execute({
      sql: `UPDATE connector_deliveries SET settled_at = ?, received_at = COALESCE(received_at, ?),
              outcome = ?, result_json = ?
            WHERE user_id = ? AND machine_id = ? AND delivery_id = ? AND settled_at IS NULL
            RETURNING origin, origin_id`,
      args: [
        now,
        now,
        ack.result.outcome,
        JSON.stringify(ack.result),
        userId,
        machineId,
        ack.deliveryId
      ]
    })
    await tellOrigins(done.rows, () => ack.result, now)
  }
}
