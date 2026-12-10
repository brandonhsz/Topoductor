// The host's reads of a call it was delivered: its scrubbed envelope, and the grant to start its run.
import { WebhookCallStartRequestSchema } from '@topo-cloud/connector-contract'
import { requireConnectorCaller, type ConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { callsInLastHour, toCallRow, type CallRow } from './webhook-calls'
import { readHook } from './webhook-hooks'
import { HOUR_MS, WEBHOOK_LIMITS } from './webhook-limits'
import { requireWebhookSealingKey } from './webhook-sealing-key'

export type CallParams = { params: Promise<{ callId: string }> }

async function hostCall(caller: ConnectorCaller, callId: string): Promise<CallRow> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM webhook_calls WHERE call_id = ? AND user_id = ? AND machine_id = ?',
      args: [callId, caller.userId, caller.machineId]
    })
  ).rows[0]
  if (!row) {
    throw new HttpError(404, 'webhook_call_not_found')
  }
  return toCallRow(row)
}

const NEVER_STARTS = new Set([
  'cancelled',
  'ignored',
  'paused',
  'refused',
  'missed',
  'unavailable',
  'unverifiable'
])

/** GET /v1/connector/webhook-calls/:callId/envelope; 410 once cancelled or past its retention. */
export async function readCallEnvelope(request: Request, context: CallParams) {
  requireWebhookSealingKey()
  const caller = await requireConnectorCaller(request)
  const call = await hostCall(caller, (await context.params).callId)
  if (call.state === 'cancelled' || !call.envelope) {
    throw new HttpError(410, 'settled')
  }
  return call.envelope
}

type StartAnswer = { started: true; runId?: string } | { started: false; retryAt: number }

async function grantStart(
  caller: ConnectorCaller,
  callId: string,
  runId: string | null,
  now: number,
  again = true
): Promise<StartAnswer> {
  const call = await hostCall(caller, callId)
  if (call.state === 'started') {
    if (call.runId !== null && runId !== null && call.runId !== runId) {
      throw new HttpError(409, 'started_for_another_run', { runId: call.runId })
    }
    return { started: true, ...(call.runId ? { runId: call.runId } : {}) }
  }
  if (NEVER_STARTS.has(call.state)) {
    throw new HttpError(410, 'settled')
  }
  const hook = await readHook(call.hookId)
  const db = await getDatabase()
  if (!hook || hook.state === 'deleted' || hook.state === 'paused' || hook.epoch !== call.epoch) {
    await db.execute({
      sql: `UPDATE webhook_calls SET state = 'cancelled', reason = 'epoch', settled_at = ?
            WHERE call_id = ? AND state IN ('queued', 'delivered')`,
      args: [now, call.callId]
    })
    throw new HttpError(410, 'settled')
  }
  const started = await callsInLastHour(hook, 'started_at', now)
  const hookFull = started.hook >= hook.runCap
  if (hookFull || started.account >= WEBHOOK_LIMITS.accountRunsPerHour) {
    // When the oldest start in the full window leaves it.
    const oldest = (hookFull ? started.hookOldest : started.accountOldest) ?? now
    return { started: false, retryAt: oldest + HOUR_MS }
  }
  const granted = await db.execute({
    sql: `UPDATE webhook_calls SET state = 'started', run_id = ?, started_at = ?
          WHERE call_id = ? AND state IN ('queued', 'delivered')`,
    args: [runId, now, call.callId]
  })
  if (granted.rowsAffected === 0 && again) {
    // Another request started or settled it first: answer as that one left it.
    return grantStart(caller, callId, runId, now, false)
  }
  return { started: true, ...(runId ? { runId } : {}) }
}

/**
 * POST /v1/connector/webhook-calls/:callId/start: one grant per call, bound to its run, within the
 * hook's and the account's runs per hour. A repeat for the same run gets the same grant.
 */
export async function startCall(request: Request, context: CallParams, now = Date.now()) {
  requireWebhookSealingKey()
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(request, WebhookCallStartRequestSchema.partial({ runId: true }))
  return grantStart(caller, (await context.params).callId, body.runId ?? null, now)
}
