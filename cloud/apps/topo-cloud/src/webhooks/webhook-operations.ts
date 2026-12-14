// A hook route's operationId makes a retry safe: its first answer is kept, sealed, and answered again.
import { sealWithKey, unsealWithKey } from '../auth/opaque-tokens'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'

/** A repeated operationId's first answer, sealed, so a generated secret is never stored in the clear. */
export async function rememberedAnswer<T>(
  sealingKey: Buffer,
  caller: ConnectorCaller,
  operationKey: string
): Promise<{ hookId: string; answer: T | null } | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT hook_id, answer_sealed FROM webhook_operations WHERE user_id = ? AND operation_key = ?',
      args: [caller.userId, operationKey]
    })
  ).rows[0]
  if (!row) {
    return null
  }
  const sealed = typeof row.answer_sealed === 'string' ? row.answer_sealed : null
  const answer = sealed ? unsealWithKey(sealingKey, sealed, operationKey) : null
  return { hookId: String(row.hook_id), answer: answer ? (JSON.parse(answer) as T) : null }
}

export function rememberStatement(
  sealingKey: Buffer,
  caller: ConnectorCaller,
  operationKey: string,
  hookId: string,
  answer: unknown,
  now: number
) {
  return {
    sql: `INSERT INTO webhook_operations (user_id, operation_key, hook_id, answer_sealed, created_at)
          VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    args: [
      caller.userId,
      operationKey,
      hookId,
      answer === undefined ? null : sealWithKey(sealingKey, JSON.stringify(answer), operationKey),
      now
    ]
  }
}
