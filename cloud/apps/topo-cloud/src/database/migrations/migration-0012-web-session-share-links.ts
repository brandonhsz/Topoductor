import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0012_WEB_SESSION_SHARE_LINKS: SchemaMigration = {
  id: '0012_web_session_share_links',
  statements: [
    // The host holds the token itself; null means no share link yet (older Topo).
    'ALTER TABLE remote_web_sessions ADD COLUMN share_token_hash TEXT',
    'CREATE INDEX remote_web_sessions_by_share ON remote_web_sessions (share_token_hash)'
  ]
}
