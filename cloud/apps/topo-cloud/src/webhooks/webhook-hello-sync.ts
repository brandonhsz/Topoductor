// A host's hello decides its hooks: a rule it lists makes its hook live with that rule; a live hook
// whose rule it shows gone is orphaned, and an orphan left long enough is deleted and tombstoned.
import {
  helloShowsHookRuleGone,
  hookIdOfRule,
  type ConnectorHelloRequest,
  type ConnectorWebhookTrigger
} from '@topo-cloud/connector-contract'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { hostHooks, type HookRow } from './webhook-hooks'
import { WEBHOOK_LIMITS } from './webhook-limits'
import { deleteHook } from './webhook-management-routes'

function listedRules(hello: ConnectorHelloRequest): Map<string, ConnectorWebhookTrigger> {
  const rules = new Map<string, ConnectorWebhookTrigger>()
  for (const rule of hello.triggers ?? []) {
    const hookId = rule.source === 'webhook' ? hookIdOfRule(rule.id) : null
    if (hookId && rule.source === 'webhook') {
      rules.set(hookId, rule)
    }
  }
  return rules
}

async function setHook(
  hook: HookRow,
  state: HookRow['state'],
  rule: ConnectorWebhookTrigger | null,
  now: number
) {
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE webhooks SET state = ?, rule_json = COALESCE(?, rule_json),
            orphaned_at = CASE WHEN ? = 'orphaned' THEN COALESCE(orphaned_at, ?) ELSE NULL END, updated_at = ?
          WHERE hook_id = ?`,
    args: [state, rule ? JSON.stringify(rule) : null, state, now, now, hook.hookId]
  })
}

/** Applies the hello's rules to the host's hooks; answers the hooks deleted while it was away. */
export async function syncHooksWithHello(
  caller: ConnectorCaller,
  hello: ConnectorHelloRequest,
  now = Date.now()
): Promise<string[]> {
  const rules = listedRules(hello)
  for (const hook of await hostHooks(caller.userId, caller.machineId)) {
    const rule = rules.get(hook.hookId)
    if (rule && rule.automationId === hook.automationId) {
      const live = hook.state === 'paused' ? 'paused' : 'live'
      await setHook(hook, live, rule, now)
      continue
    }
    if (!helloShowsHookRuleGone(hello, hook.hookId)) {
      continue
    }
    const pendingTooLong =
      hook.state === 'pending' && now - hook.createdAt > WEBHOOK_LIMITS.pendingRuleWaitMs
    if (hook.state === 'live' || pendingTooLong) {
      await setHook(hook, 'orphaned', null, now)
    } else if (
      hook.state === 'orphaned' &&
      hook.orphanedAt !== null &&
      now - hook.orphanedAt > WEBHOOK_LIMITS.orphanRetentionMs
    ) {
      await deleteHook(hook, now)
      const db = await getDatabase()
      await db.execute({
        sql: `INSERT INTO webhook_tombstones (user_id, machine_id, hook_id, deleted_at) VALUES (?, ?, ?, ?)
              ON CONFLICT DO NOTHING`,
        args: [caller.userId, caller.machineId, hook.hookId, now]
      })
    }
  }
  const db = await getDatabase()
  await db.execute({
    sql: 'DELETE FROM webhook_tombstones WHERE user_id = ? AND machine_id = ? AND deleted_at < ?',
    args: [caller.userId, caller.machineId, now - WEBHOOK_LIMITS.tombstoneRetentionMs]
  })
  const tombstones = await db.execute({
    sql: 'SELECT hook_id FROM webhook_tombstones WHERE user_id = ? AND machine_id = ? ORDER BY deleted_at',
    args: [caller.userId, caller.machineId]
  })
  return tombstones.rows.map((row) => String(row.hook_id))
}
