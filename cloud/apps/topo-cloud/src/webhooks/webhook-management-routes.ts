// The machine's webhook routes (webhook-routes.ts), each scoped to the calling host's own hooks.
import {
  WebhookCallRowSchema,
  WebhookMintRequestSchema,
  WebhookSampleRequestSchema,
  WebhookStateRequestSchema,
  webhookCallSubject,
  type WebhookCallRow
} from '@topo-cloud/connector-contract'
import { requireConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, noContent, readJsonBody } from '../http/json-endpoint'
import { publicOrigin } from '../http/public-origin'
import { callView, storedEnvelope } from './webhook-call-envelope'
import { cancelPendingCalls, recordCall } from './webhook-calls'
import {
  hostHooks,
  requireHostHook,
  sealHookKey,
  webhookKeyHash,
  webhookView,
  type HookRow
} from './webhook-hooks'
import { newHookId, newWebhookKey } from './webhook-ids'
import { HOUR_MS, WEBHOOK_LIMITS } from './webhook-limits'
import { rememberedAnswer, rememberStatement } from './webhook-operations'
import { requireWebhookSealingKey } from './webhook-sealing-key'

export type HookParams = { params: Promise<{ hookId: string }> }

export async function hookOfCaller(request: Request, context: HookParams) {
  const sealingKey = requireWebhookSealingKey()
  const caller = await requireConnectorCaller(request)
  const hook = await requireHostHook(caller, (await context.params).hookId)
  return { sealingKey, caller, hook }
}

async function countOf(sql: string, args: (string | number)[]): Promise<number> {
  const db = await getDatabase()
  return Number((await db.execute({ sql, args })).rows[0]?.n ?? 0)
}

/** POST /v1/connector/webhooks: a new pending hook for one of this host's automations. */
export async function mintWebhook(request: Request, now = Date.now()) {
  const sealingKey = requireWebhookSealingKey()
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(request, WebhookMintRequestSchema)
  const origin = publicOrigin(request)
  const operationKey = `mint:${body.operationId}`
  const known = await rememberedAnswer(sealingKey, caller, operationKey)
  if (known) {
    return webhookView(await requireHostHook(caller, known.hookId), origin, now)
  }
  const { userId, machineId } = caller
  const onHost = await countOf(
    'SELECT COUNT(*) AS n FROM connector_host_bots WHERE user_id = ? AND machine_id = ? AND bot_id = ?',
    [userId, machineId, body.botId]
  )
  if (onHost === 0) {
    throw new HttpError(409, 'bot_not_on_host')
  }
  const taken = await countOf(
    `SELECT COUNT(*) AS n FROM webhooks WHERE user_id = ? AND machine_id = ? AND automation_id = ?
       AND state != 'deleted'`,
    [userId, machineId, body.automationId]
  )
  if (taken > 0) {
    throw new HttpError(409, 'automation_has_webhook')
  }
  if (
    (await countOf(`SELECT COUNT(*) AS n FROM webhooks WHERE user_id = ? AND state != 'deleted'`, [
      userId
    ])) >= WEBHOOK_LIMITS.maxHooksPerAccount
  ) {
    throw new HttpError(403, 'account_webhook_cap')
  }
  if (
    (await countOf(
      `SELECT COUNT(*) AS n FROM webhooks WHERE user_id = ? AND machine_id = ? AND state != 'deleted'`,
      [userId, machineId]
    )) >= WEBHOOK_LIMITS.maxHooksPerHost
  ) {
    throw new HttpError(403, 'host_webhook_cap')
  }
  if (
    (await countOf('SELECT COUNT(*) AS n FROM webhooks WHERE user_id = ? AND created_at > ?', [
      userId,
      now - HOUR_MS
    ])) >= WEBHOOK_LIMITS.maxMintsPerHour
  ) {
    throw new HttpError(429, 'webhook_mint_rate', {}, { 'retry-after': '600' })
  }
  const hookId = newHookId()
  const key = newWebhookKey()
  const db = await getDatabase()
  try {
    await db.batch(
      [
        {
          sql: `INSERT INTO webhooks (hook_id, user_id, machine_id, automation_id, bot_id, state, epoch,
                  key_generation, key_hash, key_sealed, run_cap, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 'pending', 1, 1, ?, ?, ?, ?, ?)`,
          args: [
            hookId,
            userId,
            machineId,
            body.automationId,
            body.botId,
            webhookKeyHash(key),
            sealHookKey(sealingKey, hookId, key),
            WEBHOOK_LIMITS.hookRunsPerHour,
            now,
            now
          ]
        },
        {
          sql: `INSERT INTO webhook_operations (user_id, operation_key, hook_id, created_at) VALUES (?, ?, ?, ?)`,
          args: [userId, operationKey, hookId, now]
        }
      ],
      'write'
    )
  } catch (error) {
    // The same operationId minted concurrently: answer with that one's hook.
    const raced = await rememberedAnswer(sealingKey, caller, operationKey)
    if (!raced) {
      throw error
    }
    return webhookView(await requireHostHook(caller, raced.hookId), origin, now)
  }
  return webhookView(await requireHostHook(caller, hookId), origin, now)
}

/** GET /v1/connector/webhooks?botId=: this host's hooks, all or one bot's. */
export async function listWebhooks(request: Request, now = Date.now()) {
  requireWebhookSealingKey()
  const caller = await requireConnectorCaller(request)
  const botId = new URL(request.url).searchParams.get('botId')
  const origin = publicOrigin(request)
  const hooks = (await hostHooks(caller.userId, caller.machineId)).filter(
    (hook) => botId === null || hook.botId === botId
  )
  return { hooks: await Promise.all(hooks.map((hook) => webhookView(hook, origin, now))) }
}

export async function readWebhook(request: Request, context: HookParams, now = Date.now()) {
  const { hook } = await hookOfCaller(request, context)
  return webhookView(hook, publicOrigin(request), now)
}

export async function updateHook(
  hookId: string,
  sets: string,
  args: (string | number | null)[],
  now: number
) {
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE webhooks SET ${sets}, updated_at = ? WHERE hook_id = ?`,
    args: [...args, now, hookId]
  })
}

/** Deletes a hook as its host asks, or as the cloud lets an orphan go; its calls not yet started are cancelled. */
export async function deleteHook(hook: HookRow, now: number): Promise<void> {
  await updateHook(hook.hookId, `state = 'deleted', deleted_at = ?, epoch = epoch + 1`, [now], now)
  await cancelPendingCalls(hook, 'deleted', now)
}

/** DELETE /v1/connector/webhooks/:hookId → 204. */
export async function removeWebhook(request: Request, context: HookParams, now = Date.now()) {
  const { hook } = await hookOfCaller(request, context)
  await deleteHook(hook, now)
  return noContent()
}

/** PUT /v1/connector/webhooks/:hookId/state: pause (raises the epoch, cancels unstarted calls) or resume. */
export async function setWebhookState(request: Request, context: HookParams, now = Date.now()) {
  const { sealingKey, caller, hook } = await hookOfCaller(request, context)
  const body = await readJsonBody(request, WebhookStateRequestSchema)
  const operationKey = `state:${body.operationId}`
  if (!(await rememberedAnswer(sealingKey, caller, operationKey))) {
    if (body.state === 'paused' && hook.state !== 'paused') {
      await updateHook(hook.hookId, `state = 'paused', epoch = epoch + 1`, [], now)
      await cancelPendingCalls(hook, 'paused', now)
    } else if (body.state === 'live' && hook.state === 'paused') {
      await updateHook(hook.hookId, 'state = ?', [hook.rule ? 'live' : 'pending'], now)
    }
    const db = await getDatabase()
    await db.execute(
      rememberStatement(sealingKey, caller, operationKey, hook.hookId, undefined, now)
    )
  }
  return webhookView(await requireHostHook(caller, hook.hookId), publicOrigin(request), now)
}

/** POST /v1/connector/webhooks/:hookId/sample → {callId}: a sample call, past the filters, to the host. */
export async function sendSampleCall(request: Request, context: HookParams, now = Date.now()) {
  const { sealingKey, caller, hook } = await hookOfCaller(request, context)
  const body = await readJsonBody(request, WebhookSampleRequestSchema)
  const operationKey = `sample:${body.operationId}`
  const known = await rememberedAnswer<{ callId: string }>(sealingKey, caller, operationKey)
  if (known?.answer) {
    return known.answer
  }
  const headers = { 'content-type': 'application/json', 'user-agent': 'Topo sample call' }
  const envelope = storedEnvelope({
    receivedAt: now,
    contentType: 'application/json',
    headers,
    body: {
      kind: 'json',
      value: {
        sample: true,
        message: 'A sample call from Topo',
        sentAt: new Date(now).toISOString()
      }
    }
  })
  const subject = hook.rule
    ? webhookCallSubject(hook.rule, callView(headers, envelope.body))
    : undefined
  const callId = await recordCall(
    hook,
    { envelope, state: 'queued', sample: true, subject, signatureValid: false },
    now
  )
  if (!callId) {
    throw new HttpError(500, 'server_error')
  }
  const answer = { callId }
  const db = await getDatabase()
  await db.execute(rememberStatement(sealingKey, caller, operationKey, hook.hookId, answer, now))
  return answer
}

/** GET /v1/connector/webhooks/:hookId/calls: newest first, calls beside per-minute tallies. */
export async function listWebhookCalls(request: Request, context: HookParams) {
  const { hook } = await hookOfCaller(request, context)
  const db = await getDatabase()
  const [calls, tallies] = await Promise.all([
    db.execute({
      sql: `SELECT call_id, received_at, state, sample, run_id, reason FROM webhook_calls WHERE hook_id = ?
            ORDER BY received_at DESC, rowid DESC LIMIT ?`,
      args: [hook.hookId, WEBHOOK_LIMITS.maxCallRows]
    }),
    db.execute({
      sql: `SELECT kind, minute, count FROM webhook_call_tallies WHERE hook_id = ?
            ORDER BY minute DESC LIMIT ?`,
      args: [hook.hookId, WEBHOOK_LIMITS.maxCallRows]
    })
  ])
  const rows: { at: number; row: WebhookCallRow }[] = [
    ...calls.rows.map((row) => ({
      at: Number(row.received_at),
      row: WebhookCallRowSchema.parse({
        kind: 'call',
        callId: String(row.call_id),
        receivedAt: Number(row.received_at),
        state: String(row.state),
        ...(Number(row.sample) === 1 ? { sample: true } : {}),
        ...(typeof row.run_id === 'string' ? { runId: row.run_id } : {}),
        ...(typeof row.reason === 'string' ? { reason: row.reason } : {})
      })
    })),
    ...tallies.rows.map((row) => ({
      at: Number(row.minute),
      row: WebhookCallRowSchema.parse({
        kind: String(row.kind),
        minute: Number(row.minute),
        count: Number(row.count)
      })
    }))
  ]
  rows.sort((a, b) => b.at - a.at)
  return { calls: rows.slice(0, WEBHOOK_LIMITS.maxCallRows).map(({ row }) => row) }
}
