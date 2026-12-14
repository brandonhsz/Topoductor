import { setTimeout as sleep } from 'node:timers/promises'
import { CONNECTOR_LIMITS, ConnectorPollRequestSchema } from '@topo-cloud/connector-contract'
import { getDatabase } from '../database/topo-cloud-database'
import { readJsonBody } from '../http/json-endpoint'
import { leaseDeliveries, unsettledDeliveries } from './connector-delivery-queue'
import { requireCurrentHello } from './connector-hosts'
import { requireConnectorCaller } from './connector-tokens'

/**
 * How a poll is paced. A serverless function can't hold a poll for the desktop's 50 s cheaply, so it
 * looks for work every `checkMs` for up to `holdMs`, then answers empty with `pausedForMs`, which the
 * machine waits out before its next poll. Work queued at any moment reaches the machine within about
 * max(checkMs, pauseMs) plus two round trips.
 */
export type PollPacing = { holdMs: number; checkMs: number; pauseMs: number }

export const DEFAULT_POLL_PACING: PollPacing = { holdMs: 8_000, checkMs: 1_000, pauseMs: 5_000 }

function envMs(value: string | undefined, fallback: number, max: number): number {
  const parsed = value === undefined || value.trim() === '' ? Number.NaN : Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? Math.min(parsed, max) : fallback
}

export function readPollPacing(env: NodeJS.ProcessEnv = process.env): PollPacing {
  // Both well under the machine's 70 s poll timeout and a function's run limit.
  return {
    holdMs: envMs(env.TOPO_CONNECTOR_POLL_HOLD_MS, DEFAULT_POLL_PACING.holdMs, 25_000),
    checkMs: Math.max(
      100,
      envMs(env.TOPO_CONNECTOR_POLL_CHECK_MS, DEFAULT_POLL_PACING.checkMs, 10_000)
    ),
    pauseMs: envMs(env.TOPO_CONNECTOR_POLL_PAUSE_MS, DEFAULT_POLL_PACING.pauseMs, 60_000)
  }
}

/** POST /v1/connector/poll. */
export async function pollConnector(request: Request) {
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(request, ConnectorPollRequestSchema)
  let host = await requireCurrentHello(caller, body.helloRev)
  const pacing = readPollPacing()
  // A wake-channel machine asks for its own hold; never longer than ours.
  const holdMs = Math.max(0, Math.min(body.holdMs ?? pacing.holdMs, pacing.holdMs))
  const db = await getDatabase()
  let unsettled: Awaited<ReturnType<typeof unsettledDeliveries>> | undefined
  if (!host.unsettledListed) {
    unsettled = await unsettledDeliveries(caller.userId, caller.machineId)
    await db.execute({
      sql: `UPDATE connector_hosts SET unsettled_listed = 1
            WHERE user_id = ? AND machine_id = ? AND hello_rev = ?`,
      args: [caller.userId, caller.machineId, body.helloRev]
    })
  }
  const started = Date.now()
  let deliveries = await leaseDeliveries(host)
  while (deliveries.length === 0 && !unsettled?.length && !request.signal.aborted) {
    const left = holdMs - (Date.now() - started)
    if (left <= 0) {
      break
    }
    await sleep(Math.min(pacing.checkMs, left))
    // A newer hello (the machine's bots changed) ends this poll with the 409 that asks for it.
    host = await requireCurrentHello(caller, body.helloRev)
    deliveries = await leaseDeliveries(host)
  }
  const serverNow = Date.now()
  await db.execute({
    sql: 'UPDATE connector_hosts SET last_poll_at = ? WHERE user_id = ? AND machine_id = ?',
    args: [serverNow, caller.userId, caller.machineId]
  })
  return {
    v: 1,
    serverNow,
    holdMs: Math.min(holdMs, CONNECTOR_LIMITS.pollTimeoutMs - 1),
    ...(unsettled ? { unsettled } : {}),
    deliveries,
    // Nothing came: the machine waits before polling again. With work, it polls again at once.
    ...(deliveries.length === 0 && pacing.pauseMs > 0
      ? { control: { pausedForMs: pacing.pauseMs } }
      : {})
  }
}
