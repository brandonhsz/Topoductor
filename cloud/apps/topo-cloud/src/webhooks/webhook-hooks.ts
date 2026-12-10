import { createHash, timingSafeEqual } from 'node:crypto'
import {
  WEBHOOK_KEY_PATTERN,
  webhookPath,
  type ConnectorWebhookTrigger,
  type WebhookAdapterId,
  type WebhookCallState,
  type WebhookView
} from '@topo-cloud/connector-contract'
import type { Row } from '@libsql/client'
import { sealWithKey, unsealWithKey } from '../auth/opaque-tokens'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'

export type HookState = 'pending' | 'live' | 'paused' | 'orphaned' | 'deleted'

export type HookRow = {
  hookId: string
  userId: string
  machineId: string
  automationId: string
  botId: string
  state: HookState
  epoch: number
  keyGeneration: number
  keyHash: string
  keySealed: string
  previousKeyHash: string | null
  previousKeyExpiresAt: number | null
  adapter: WebhookAdapterId | null
  secretSealed: string | null
  /** The hook's rule as its host's last hello listed it; null until one did. */
  rule: ConnectorWebhookTrigger | null
  runCap: number
  createdAt: number
  orphanedAt: number | null
}

const optionalNumber = (value: unknown) =>
  value === null || value === undefined ? null : Number(value)
const optionalString = (value: unknown) => (typeof value === 'string' ? value : null)

export function toHookRow(row: Row): HookRow {
  return {
    hookId: String(row.hook_id),
    userId: String(row.user_id),
    machineId: String(row.machine_id),
    automationId: String(row.automation_id),
    botId: String(row.bot_id),
    state: String(row.state) as HookState,
    epoch: Number(row.epoch),
    keyGeneration: Number(row.key_generation),
    keyHash: String(row.key_hash),
    keySealed: String(row.key_sealed),
    previousKeyHash: optionalString(row.previous_key_hash),
    previousKeyExpiresAt: optionalNumber(row.previous_key_expires_at),
    adapter: optionalString(row.adapter) as WebhookAdapterId | null,
    secretSealed: optionalString(row.secret_sealed),
    rule:
      typeof row.rule_json === 'string'
        ? (JSON.parse(row.rule_json) as ConnectorWebhookTrigger)
        : null,
    runCap: Number(row.run_cap),
    createdAt: Number(row.created_at),
    orphanedAt: optionalNumber(row.orphaned_at)
  }
}

export async function readHook(hookId: string): Promise<HookRow | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({ sql: 'SELECT * FROM webhooks WHERE hook_id = ?', args: [hookId] })
  ).rows[0]
  return row ? toHookRow(row) : null
}

/** One of the calling host's hooks, or 404: a hook of another host or account is never named. */
export async function requireHostHook(caller: ConnectorCaller, hookId: string): Promise<HookRow> {
  const hook = await readHook(hookId)
  if (
    !hook ||
    hook.state === 'deleted' ||
    hook.userId !== caller.userId ||
    hook.machineId !== caller.machineId
  ) {
    throw new HttpError(404, 'webhook_not_found')
  }
  return hook
}

export async function hostHooks(userId: string, machineId: string): Promise<HookRow[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: `SELECT * FROM webhooks WHERE user_id = ? AND machine_id = ? AND state != 'deleted'
            ORDER BY created_at`,
      args: [userId, machineId]
    })
  ).rows
  return rows.map(toHookRow)
}

export function webhookKeyHash(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

/** Whether `key` opens the hook: its key, or the previous one while its overlap lasts. Constant time. */
export function hookKeyMatches(hook: HookRow, key: string | null, now: number): boolean {
  const given = Buffer.from(webhookKeyHash(key && WEBHOOK_KEY_PATTERN.test(key) ? key : ''), 'hex')
  const matches = (hash: string | null) =>
    hash !== null && timingSafeEqual(Buffer.from(hash, 'hex'), given)
  const current = matches(hook.keyHash)
  const previous =
    hook.previousKeyExpiresAt !== null &&
    hook.previousKeyExpiresAt > now &&
    matches(hook.previousKeyHash)
  return key !== null && WEBHOOK_KEY_PATTERN.test(key) && (current || previous)
}

const keyContext = (hookId: string) => `webhook-key:${hookId}`
const secretContext = (hookId: string) => `webhook-secret:${hookId}`

export function sealHookKey(sealingKey: Buffer, hookId: string, key: string): string {
  return sealWithKey(sealingKey, key, keyContext(hookId))
}

export function unsealHookKey(sealingKey: Buffer, hook: HookRow): string | null {
  return unsealWithKey(sealingKey, hook.keySealed, keyContext(hook.hookId))
}

export function sealHookSecret(sealingKey: Buffer, hookId: string, secret: string): string {
  return sealWithKey(sealingKey, secret, secretContext(hookId))
}

export function unsealHookSecret(sealingKey: Buffer, hook: HookRow): string | null {
  return hook.secretSealed === null
    ? null
    : unsealWithKey(sealingKey, hook.secretSealed, secretContext(hook.hookId))
}

/** The hook as every route returns it; never its key. */
export async function webhookView(
  hook: HookRow,
  origin: string,
  now = Date.now()
): Promise<WebhookView> {
  const db = await getDatabase()
  const [last, pending] = await Promise.all([
    db.execute({
      sql: `SELECT received_at, state, signature_valid FROM webhook_calls WHERE hook_id = ?
            ORDER BY received_at DESC, rowid DESC LIMIT 1`,
      args: [hook.hookId]
    }),
    db.execute({
      sql: `SELECT COUNT(*) AS n FROM webhook_calls WHERE hook_id = ? AND state IN ('queued', 'delivered')`,
      args: [hook.hookId]
    })
  ])
  const lastRow = last.rows[0]
  return {
    hookId: hook.hookId,
    automationId: hook.automationId,
    botId: hook.botId,
    state: hook.state === 'deleted' ? 'paused' : hook.state,
    epoch: hook.epoch,
    hostGen: 1,
    keyGeneration: hook.keyGeneration,
    url: `${origin}${webhookPath(hook.hookId)}`,
    adapter: hook.adapter,
    previousKeyExpiresAt:
      hook.previousKeyExpiresAt !== null && hook.previousKeyExpiresAt > now
        ? hook.previousKeyExpiresAt
        : null,
    lastCall: lastRow
      ? {
          at: Number(lastRow.received_at),
          state: String(lastRow.state) as WebhookCallState,
          signatureValid: Number(lastRow.signature_valid) === 1
        }
      : null,
    pendingCalls: Number(pending.rows[0]?.n ?? 0)
  }
}
