import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0014_WEB_PUSH_SUBSCRIPTIONS: SchemaMigration = {
  id: '0014_web_push_subscriptions',
  statements: [
    // A browser's Push API subscription, owned by the account that last saved it.
    `CREATE TABLE web_push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        label TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    'CREATE UNIQUE INDEX web_push_subscriptions_by_endpoint ON web_push_subscriptions (endpoint)',
    'CREATE INDEX web_push_subscriptions_by_user ON web_push_subscriptions (user_id, updated_at)'
  ]
}
