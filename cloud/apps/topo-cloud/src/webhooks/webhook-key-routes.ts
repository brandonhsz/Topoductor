// A hook's key and signing secret: the routes that unseal, replace or set them.
import {
  WebhookRevealRequestSchema,
  WebhookRotateRequestSchema,
  WebhookSecretRequestSchema
} from '@topo-cloud/connector-contract'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { generateAdapterSecret } from './webhook-adapter-signatures'
import { cancelPendingCalls } from './webhook-calls'
import { sealHookKey, sealHookSecret, unsealHookKey, webhookKeyHash } from './webhook-hooks'
import { newWebhookKey } from './webhook-ids'
import { WEBHOOK_LIMITS } from './webhook-limits'
import { hookOfCaller, updateHook, type HookParams } from './webhook-management-routes'
import { rememberedAnswer, rememberStatement } from './webhook-operations'

/** POST /v1/connector/webhooks/:hookId/reveal → {key}: the only route that unseals one. */
export async function revealWebhookKey(request: Request, context: HookParams) {
  const { sealingKey, hook } = await hookOfCaller(request, context)
  await readJsonBody(request, WebhookRevealRequestSchema)
  const key = unsealHookKey(sealingKey, hook)
  if (!key) {
    throw new HttpError(503, 'webhooks_unavailable')
  }
  return { key }
}

/** POST /v1/connector/webhooks/:hookId/rotate → {cancelledCalls}. The old key overlaps unless stopNow. */
export async function rotateWebhookKey(request: Request, context: HookParams, now = Date.now()) {
  const { sealingKey, caller, hook } = await hookOfCaller(request, context)
  const body = await readJsonBody(request, WebhookRotateRequestSchema)
  const operationKey = `rotate:${body.operationId}`
  const known = await rememberedAnswer<{ cancelledCalls: number }>(sealingKey, caller, operationKey)
  if (known?.answer) {
    return known.answer
  }
  const key = newWebhookKey()
  await updateHook(
    hook.hookId,
    `key_hash = ?, key_sealed = ?, key_generation = key_generation + 1, previous_key_hash = ?,
       previous_key_expires_at = ?${body.stopNow ? ', epoch = epoch + 1' : ''}`,
    [
      webhookKeyHash(key),
      sealHookKey(sealingKey, hook.hookId, key),
      body.stopNow ? null : hook.keyHash,
      body.stopNow ? null : now + WEBHOOK_LIMITS.previousKeyOverlapMs
    ],
    now
  )
  const answer = {
    cancelledCalls: body.stopNow ? await cancelPendingCalls(hook, 'revoked', now) : 0
  }
  const db = await getDatabase()
  await db.execute(rememberStatement(sealingKey, caller, operationKey, hook.hookId, answer, now))
  return answer
}

/** PUT /v1/connector/webhooks/:hookId/secret: the sender's adapter and signing secret, pasted or generated. */
export async function setWebhookSecret(request: Request, context: HookParams, now = Date.now()) {
  const { sealingKey, caller, hook } = await hookOfCaller(request, context)
  const body = await readJsonBody(request, WebhookSecretRequestSchema)
  if ((body.secret === undefined) === (body.generate === undefined)) {
    throw new HttpError(400, 'invalid_request')
  }
  const operationKey = `secret:${body.operationId}`
  const known = await rememberedAnswer<{ secret?: string }>(sealingKey, caller, operationKey)
  if (known?.answer) {
    return known.answer
  }
  const secret = body.secret ?? generateAdapterSecret(body.adapter)
  await updateHook(
    hook.hookId,
    'adapter = ?, secret_sealed = ?',
    [body.adapter, sealHookSecret(sealingKey, hook.hookId, secret)],
    now
  )
  const answer = body.generate ? { secret } : {}
  const db = await getDatabase()
  await db.execute(rememberStatement(sealingKey, caller, operationKey, hook.hookId, answer, now))
  return answer
}

export type { HookParams }
