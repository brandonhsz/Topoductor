import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0010_CLOUD_WEB_SESSIONS: SchemaMigration = {
  id: '0010_cloud_web_sessions',
  statements: [
    // Hosts that opted into web sessions, as their last poll described them.
    `CREATE TABLE web_session_hosts (
        user_id TEXT NOT NULL,
        machine_id TEXT NOT NULL,
        label TEXT NOT NULL,
        platform TEXT NOT NULL,
        topo_version TEXT NOT NULL,
        web_client INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, machine_id)
      )`,
    `CREATE TABLE remote_web_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        machine_id TEXT NOT NULL,
        state TEXT NOT NULL,
        ttl_ms INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        stopped_at INTEGER,
        error TEXT
      )`,
    'CREATE INDEX remote_web_sessions_by_user ON remote_web_sessions (user_id, created_at)',
    // Sealed offers are opaque here: only the browser that asked can open them.
    `CREATE TABLE remote_web_session_commands (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        machine_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        browser_public_key TEXT,
        created_at INTEGER NOT NULL,
        leased_at INTEGER,
        completed_at INTEGER,
        sealed_offer TEXT,
        error TEXT
      )`,
    'CREATE INDEX remote_web_session_commands_by_host ON remote_web_session_commands (user_id, machine_id, completed_at)'
  ]
}
