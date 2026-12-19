import { newRecordId } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'

// Oldest subscriptions past this are dropped; hosts register each one with the push gateway.
export const WEB_PUSH_SUBSCRIPTIONS_PER_USER = 10

export type WebPushSubscriptionRecord = {
  id: string
  endpoint: string
  keys: { p256dh: string; auth: string }
  label: string
  updatedAt: number
}

/** The endpoint is the browser's identity: saving it again moves it to this account. */
export async function saveWebPushSubscription(
  userId: string,
  subscription: { endpoint: string; keys: { p256dh: string; auth: string }; label: string },
  now = Date.now()
): Promise<string> {
  const db = await getDatabase()
  const id = newRecordId('wps')
  const saved = await db.execute({
    sql: `INSERT INTO web_push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh,
            auth = excluded.auth, label = excluded.label, updated_at = excluded.updated_at
          RETURNING id`,
    args: [
      id,
      userId,
      subscription.endpoint,
      subscription.keys.p256dh,
      subscription.keys.auth,
      subscription.label,
      now,
      now
    ]
  })
  await db.execute({
    sql: `DELETE FROM web_push_subscriptions WHERE user_id = ? AND id NOT IN (
            SELECT id FROM web_push_subscriptions WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?)`,
    args: [userId, userId, WEB_PUSH_SUBSCRIPTIONS_PER_USER]
  })
  return String(saved.rows[0]?.id ?? id)
}

export async function listWebPushSubscriptions(
  userId: string
): Promise<WebPushSubscriptionRecord[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: 'SELECT * FROM web_push_subscriptions WHERE user_id = ? ORDER BY updated_at DESC',
      args: [userId]
    })
  ).rows
  return rows.map((row) => ({
    id: String(row.id),
    endpoint: String(row.endpoint),
    keys: { p256dh: String(row.p256dh), auth: String(row.auth) },
    label: String(row.label),
    updatedAt: Number(row.updated_at)
  }))
}

export async function deleteWebPushSubscriptionByEndpoint(
  userId: string,
  endpoint: string
): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: 'DELETE FROM web_push_subscriptions WHERE user_id = ? AND endpoint = ?',
    args: [userId, endpoint]
  })
}

export async function deleteWebPushSubscriptionsById(
  userId: string,
  ids: readonly string[]
): Promise<void> {
  if (ids.length === 0) {
    return
  }
  const db = await getDatabase()
  await db.execute({
    sql: `DELETE FROM web_push_subscriptions WHERE user_id = ? AND id IN (${ids.map(() => '?').join(', ')})`,
    args: [userId, ...ids]
  })
}
