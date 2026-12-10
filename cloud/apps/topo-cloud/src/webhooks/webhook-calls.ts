// A hook's calls in the cloud: admitted calls become trigger deliveries to the hook's host, which
// fetches the envelope and asks to start the run. The cloud keeps its part of each call's state.
import {
  CONNECTOR_LIMITS,
  webhookActorId,
  webhookRuleId,
  type WebhookCallState,
  type WebhookEnvelope,
  type WebhookNoticeCondition
} from '@topo-cloud/connector-contract'
import type { Row } from '@libsql/client'
import { cancelDelivery, enqueueDelivery } from '../connector/connector-delivery-queue'
import { getDatabase } from '../database/topo-cloud-database'
import type { HookRow } from './webhook-hooks'
import { newCallId } from './webhook-ids'
import { HOUR_MS, MINUTE_MS, WEBHOOK_LIMITS } from './webhook-limits'

export const PENDING_CALL_STATES = ['queued', 'delivered'] as const

export type CallRow = {
  callId: string
  hookId: string
  userId: string
  machineId: string
  receivedAt: number
  state: WebhookCallState
  reason: string | null
  sample: boolean
  epoch: number
  runId: string | null
  startedAt: number | null
  envelope: WebhookEnvelope | null
}

export function toCallRow(row: Row): CallRow {
  return {
    callId: String(row.call_id),
    hookId: String(row.hook_id),
    userId: String(row.user_id),
    machineId: String(row.machine_id),
    receivedAt: Number(row.received_at),
    state: String(row.state) as WebhookCallState,
    reason: typeof row.reason === 'string' ? row.reason : null,
    sample: Number(row.sample) === 1,
    epoch: Number(row.epoch),
    runId: typeof row.run_id === 'string' ? row.run_id : null,
    startedAt: row.started_at === null ? null : Number(row.started_at),
    envelope:
      typeof row.envelope_json === 'string'
        ? (JSON.parse(row.envelope_json) as WebhookEnvelope)
        : null
  }
}

const triggerDeliveryId = (callId: string) => `trigger:${callId}`

type NewCall = {
  envelope: WebhookEnvelope
  state: 'queued' | 'ignored' | 'paused'
  reason?: string
  sample?: boolean
  subject?: string
  dedupeKey?: string | null
  signatureValid: boolean
}

/**
 * Records a call; a queued one also goes to the hook's host as a trigger delivery. Null when the
 * sender's dedupe key was already seen for this hook.
 */
export async function recordCall(
  hook: HookRow,
  call: NewCall,
  now = Date.now()
): Promise<string | null> {
  const db = await getDatabase()
  const callId = newCallId()
  const inserted = await db.execute({
    sql: `INSERT INTO webhook_calls (call_id, hook_id, user_id, machine_id, received_at, state, reason, sample,
            epoch, subject, dedupe_key, signature_valid, envelope_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT DO NOTHING`,
    args: [
      callId,
      hook.hookId,
      hook.userId,
      hook.machineId,
      call.envelope.receivedAt,
      call.state,
      call.reason ?? null,
      call.sample ? 1 : 0,
      hook.epoch,
      call.subject ?? null,
      call.dedupeKey ?? null,
      call.signatureValid ? 1 : 0,
      JSON.stringify(call.envelope)
    ]
  })
  if (inserted.rowsAffected === 0) {
    return null
  }
  if (call.state === 'queued') {
    const graceMs = (hook.rule?.graceMinutes ?? 0) * MINUTE_MS
    const waitMs = Math.min(
      Math.max(graceMs, WEBHOOK_LIMITS.minTriggerWaitMs),
      CONNECTOR_LIMITS.maxTriggerWaitMs
    )
    const deliveryId = triggerDeliveryId(callId)
    await enqueueDelivery(
      {
        userId: hook.userId,
        machineId: hook.machineId,
        deliveryId,
        kind: 'trigger',
        conversation: { source: 'webhook', externalId: deliveryId },
        expiresAt: now + waitMs,
        fields: {
          automationId: hook.automationId,
          triggerId: webhookRuleId(hook.hookId),
          botId: hook.rule?.botId ?? hook.botId,
          event: {
            key: callId,
            actorId: webhookActorId(hook.hookId),
            occurredAt: call.envelope.receivedAt,
            ...(call.subject ? { subject: call.subject } : {}),
            webhook: {
              callId,
              epoch: hook.epoch,
              hostGen: 1,
              ...(call.sample ? { sample: true } : {})
            }
          }
        },
        requiresFeatures: ['trigger', 'webhook'],
        requiresSource: null,
        origin: { kind: 'webhook_call', id: callId }
      },
      now
    )
  }
  return callId
}

export async function callIdForDedupeKey(
  hookId: string,
  dedupeKey: string
): Promise<string | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT call_id FROM webhook_calls WHERE hook_id = ? AND dedupe_key = ?',
      args: [hookId, dedupeKey]
    })
  ).rows[0]
  return row ? String(row.call_id) : null
}

/** Cancels the hook's calls not yet started (pause, delete, revoke-now); how many it cancelled. */
export async function cancelPendingCalls(
  hook: HookRow,
  reason: string,
  now = Date.now()
): Promise<number> {
  const db = await getDatabase()
  const cancelled = await db.execute({
    sql: `UPDATE webhook_calls SET state = 'cancelled', reason = ?, settled_at = ?
          WHERE hook_id = ? AND state IN ('queued', 'delivered')
          RETURNING call_id`,
    args: [reason, now, hook.hookId]
  })
  for (const row of cancelled.rows) {
    await cancelDelivery(hook.userId, hook.machineId, triggerDeliveryId(String(row.call_id)), now)
  }
  return cancelled.rows.length
}

/** Calls admitted (or started) in the rolling hour: for the hook, and for its whole account. */
export async function callsInLastHour(
  hook: Pick<HookRow, 'hookId' | 'userId'>,
  column: 'received_at' | 'started_at',
  now: number
): Promise<{
  hook: number
  account: number
  hookOldest: number | null
  accountOldest: number | null
}> {
  const db = await getDatabase()
  const counted =
    column === 'started_at'
      ? 'started_at IS NOT NULL AND started_at > ?'
      : `received_at > ? AND state NOT IN ('ignored', 'paused')`
  const [forHook, forAccount] = await Promise.all([
    db.execute({
      sql: `SELECT COUNT(*) AS n, MIN(${column}) AS oldest FROM webhook_calls WHERE hook_id = ? AND ${counted}`,
      args: [hook.hookId, now - HOUR_MS]
    }),
    db.execute({
      sql: `SELECT COUNT(*) AS n, MIN(${column}) AS oldest FROM webhook_calls WHERE user_id = ? AND ${counted}`,
      args: [hook.userId, now - HOUR_MS]
    })
  ])
  const read = (row: Row | undefined) => ({
    n: Number(row?.n ?? 0),
    oldest: row?.oldest === null || row?.oldest === undefined ? null : Number(row.oldest)
  })
  const hookCount = read(forHook.rows[0])
  const accountCount = read(forAccount.rows[0])
  return {
    hook: hookCount.n,
    account: accountCount.n,
    hookOldest: hookCount.oldest,
    accountOldest: accountCount.oldest
  }
}

export type TallyKind = 'refused' | 'over_budget' | 'duplicate'

/** Counts one refused, over-budget or duplicate request in its minute; the count in the last hour. */
export async function tallyRequest(
  hookId: string,
  kind: TallyKind,
  now = Date.now()
): Promise<number> {
  const db = await getDatabase()
  const minute = Math.floor(now / MINUTE_MS) * MINUTE_MS
  const [, total] = await db.batch(
    [
      {
        sql: `INSERT INTO webhook_call_tallies (hook_id, kind, minute, count) VALUES (?, ?, ?, 1)
              ON CONFLICT(hook_id, kind, minute) DO UPDATE SET count = count + 1`,
        args: [hookId, kind, minute]
      },
      {
        sql: `SELECT COALESCE(SUM(count), 0) AS n FROM webhook_call_tallies
              WHERE hook_id = ? AND kind = ? AND minute > ?`,
        args: [hookId, kind, now - HOUR_MS]
      }
    ],
    'write'
  )
  return Number(total?.rows[0]?.n ?? 0)
}

/** Tells the hook's host once an hour about a burst of refused calls or the cap reached. */
export async function noticeOnce(
  hook: HookRow,
  condition: WebhookNoticeCondition,
  count: number,
  now = Date.now()
): Promise<void> {
  const deliveryId = `notice:${hook.hookId}:${condition}:${Math.floor(now / HOUR_MS)}`
  await enqueueDelivery(
    {
      userId: hook.userId,
      machineId: hook.machineId,
      deliveryId,
      kind: 'webhook_notice',
      conversation: { source: 'webhook', externalId: deliveryId },
      expiresAt: now + CONNECTOR_LIMITS.deliveryTtlMs,
      fields: { hookId: hook.hookId, botId: hook.botId, condition, count, at: now },
      requiresFeatures: ['webhook'],
      requiresSource: null
    },
    now
  )
}

/** Drops envelopes and call rows past their retention, for one hook. */
export async function pruneHookCalls(hookId: string, now = Date.now()): Promise<void> {
  const db = await getDatabase()
  await db.batch(
    [
      {
        sql: 'UPDATE webhook_calls SET envelope_json = NULL WHERE hook_id = ? AND received_at < ? AND envelope_json IS NOT NULL',
        args: [hookId, now - WEBHOOK_LIMITS.envelopeRetentionMs]
      },
      {
        sql: 'DELETE FROM webhook_calls WHERE hook_id = ? AND received_at < ?',
        args: [hookId, now - WEBHOOK_LIMITS.callRetentionMs]
      },
      {
        sql: 'DELETE FROM webhook_call_tallies WHERE hook_id = ? AND minute < ?',
        args: [hookId, now - WEBHOOK_LIMITS.callRetentionMs]
      }
    ],
    'write'
  )
}
