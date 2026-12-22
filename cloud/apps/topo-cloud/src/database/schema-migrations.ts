import { MIGRATION_0001_ACCOUNTS_AND_DESKTOP_AUTH } from './migrations/migration-0001-accounts-and-desktop-auth'
import { MIGRATION_0002_CONNECTOR_CORE_AND_WEBHOOKS } from './migrations/migration-0002-connector-core-and-webhooks'
import { MIGRATION_0003_GITHUB_CONNECTOR } from './migrations/migration-0003-github-connector'
import { MIGRATION_0004_SLACK_CONNECTOR } from './migrations/migration-0004-slack-connector'
import { MIGRATION_0005_LINEAR_CONNECTOR } from './migrations/migration-0005-linear-connector'
import { MIGRATION_0006_FEEDBACK } from './migrations/migration-0006-feedback'
import { MIGRATION_0007_ARTIFACTS } from './migrations/migration-0007-artifacts'
import { MIGRATION_0008_PACKAGES } from './migrations/migration-0008-packages'
import { MIGRATION_0009_RELAY_HOSTS } from './migrations/migration-0009-relay-hosts'
import { MIGRATION_0010_CLOUD_WEB_SESSIONS } from './migrations/migration-0010-cloud-web-sessions'
import { MIGRATION_0011_WEB_SESSION_REPO_ALLOWLIST } from './migrations/migration-0011-web-session-repo-allowlist'
import { MIGRATION_0012_WEB_SESSION_SHARE_LINKS } from './migrations/migration-0012-web-session-share-links'
import { MIGRATION_0013_ACCOUNT_DEVICES } from './migrations/migration-0013-account-devices'
import { MIGRATION_0014_WEB_PUSH_SUBSCRIPTIONS } from './migrations/migration-0014-web-push-subscriptions'
import { MIGRATION_0015_CLEANUP_INDEXES } from './migrations/migration-0015-cleanup-indexes'
import { MIGRATION_0016_BOT_TURNS } from './migrations/migration-0016-bot-turns'
import { MIGRATION_0017_WEB_SESSION_PRIVATE_FOLDERS } from './migrations/migration-0017-web-session-private-folders'
import type { DatabaseClient } from './standby-failover'

export type SchemaMigration = { id: string; statements: string[] }

// Append only: an applied migration never changes; a new change is a new entry.
export const SCHEMA_MIGRATIONS: SchemaMigration[] = [
  MIGRATION_0001_ACCOUNTS_AND_DESKTOP_AUTH,
  MIGRATION_0002_CONNECTOR_CORE_AND_WEBHOOKS,
  MIGRATION_0003_GITHUB_CONNECTOR,
  MIGRATION_0004_SLACK_CONNECTOR,
  MIGRATION_0005_LINEAR_CONNECTOR,
  MIGRATION_0006_FEEDBACK,
  MIGRATION_0007_ARTIFACTS,
  MIGRATION_0008_PACKAGES,
  MIGRATION_0009_RELAY_HOSTS,
  MIGRATION_0010_CLOUD_WEB_SESSIONS,
  MIGRATION_0011_WEB_SESSION_REPO_ALLOWLIST,
  MIGRATION_0012_WEB_SESSION_SHARE_LINKS,
  MIGRATION_0013_ACCOUNT_DEVICES,
  MIGRATION_0014_WEB_PUSH_SUBSCRIPTIONS,
  MIGRATION_0015_CLEANUP_INDEXES,
  MIGRATION_0016_BOT_TURNS,
  MIGRATION_0017_WEB_SESSION_PRIVATE_FOLDERS
]

export async function applySchemaMigrations(
  client: DatabaseClient,
  migrations: SchemaMigration[] = SCHEMA_MIGRATIONS
): Promise<string[]> {
  await client.execute(
    'CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)'
  )
  const applied = new Set(
    (await client.execute('SELECT id FROM schema_migrations')).rows.map((row) => String(row.id))
  )
  const newlyApplied: string[] = []
  for (const migration of migrations) {
    if (applied.has(migration.id)) {
      continue
    }
    await client.batch(
      [
        ...migration.statements,
        {
          sql: 'INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)',
          args: [migration.id, Date.now()]
        }
      ],
      'write'
    )
    newlyApplied.push(migration.id)
  }
  return newlyApplied
}
