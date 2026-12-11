import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0011_WEB_SESSION_REPO_ALLOWLIST: SchemaMigration = {
  id: '0011_web_session_repo_allowlist',
  statements: [
    // Null means the host did not report its repos (older Topo).
    'ALTER TABLE web_session_hosts ADD COLUMN repos_json TEXT',
    // Null means the session sees every repo.
    'ALTER TABLE remote_web_sessions ADD COLUMN visible_repo_ids_json TEXT'
  ]
}
