import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0009_RELAY_HOSTS: SchemaMigration = {
  id: '0009_relay_hosts',
  statements: [
    // Why bound: a relay token for another account's host would move that host's relay placement.
    `CREATE TABLE relay_hosts (
        relay_host_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`
  ]
}
