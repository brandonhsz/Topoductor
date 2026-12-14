import {
  CONNECTOR_LIMITS,
  ConnectorAcksRequestSchema,
  ConnectorEventSchema
} from '@topo-cloud/connector-contract'
import { z } from 'zod'
import { getDatabase } from '../database/topo-cloud-database'
import { noContent, readJsonBody } from '../http/json-endpoint'
import { applyAcks } from './connector-delivery-queue'
import { requireCurrentHello } from './connector-hosts'
import { dispatchConnectorEvents } from './connector-source-handlers'
import { requireConnectorCaller } from './connector-tokens'

// A host's event batches are kept this long; later phases read the newest (reply events, snapshots).
const EVENT_BATCH_RETENTION_MS = 24 * 60 * 60 * 1000

/** POST /v1/connector/acks → 204. */
export async function postAcks(request: Request, now = Date.now()): Promise<Response> {
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(
    request,
    ConnectorAcksRequestSchema,
    CONNECTOR_LIMITS.maxRequestBytes
  )
  await requireCurrentHello(caller, body.helloRev)
  await applyAcks(caller.userId, caller.machineId, body.acks, now)
  return noContent()
}

// The envelope only: one event this cloud can't read must not wedge the machine's FIFO event queue.
const EventsEnvelope = z.object({
  v: z.union([z.literal(1), z.literal(2)]),
  helloRev: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
  events: z.array(z.unknown()).min(1)
})

/**
 * POST /v1/connector/events → 204. Applied once per seq above this hello's high-water mark; a retry or
 * late original is taken and dropped. Readable events are kept for later phases.
 */
export async function postEvents(request: Request, now = Date.now()): Promise<Response> {
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(request, EventsEnvelope, CONNECTOR_LIMITS.maxRequestBytes)
  await requireCurrentHello(caller, body.helloRev)
  const db = await getDatabase()
  const advanced = await db.execute({
    sql: `UPDATE connector_hosts SET events_seq = ?
          WHERE user_id = ? AND machine_id = ? AND hello_rev = ? AND events_seq < ?`,
    args: [body.seq, caller.userId, caller.machineId, body.helloRev, body.seq]
  })
  if (advanced.rowsAffected === 0) {
    return noContent()
  }
  const events = body.events.flatMap((event) => ConnectorEventSchema.safeParse(event).data ?? [])
  if (events.length < body.events.length) {
    console.warn(`[connector] dropped ${body.events.length - events.length} unreadable events`)
  }
  await db.batch(
    [
      {
        sql: 'DELETE FROM connector_event_batches WHERE user_id = ? AND machine_id = ? AND received_at < ?',
        args: [caller.userId, caller.machineId, now - EVENT_BATCH_RETENTION_MS]
      },
      {
        sql: `INSERT INTO connector_event_batches (user_id, machine_id, hello_rev, seq, events_json, received_at)
              VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        args: [
          caller.userId,
          caller.machineId,
          body.helloRev,
          body.seq,
          JSON.stringify(events),
          now
        ]
      }
    ],
    'write'
  )
  await dispatchConnectorEvents(caller, events)
  return noContent()
}
