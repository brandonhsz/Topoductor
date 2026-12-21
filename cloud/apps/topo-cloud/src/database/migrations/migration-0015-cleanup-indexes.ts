import type { SchemaMigration } from '../schema-migrations'

// Turso bills every row a statement scans, so a cleanup without an index costs its whole table each time.
export const MIGRATION_0015_CLEANUP_INDEXES: SchemaMigration = {
  id: '0015_cleanup_indexes',
  statements: [
    'CREATE INDEX github_webhook_deliveries_by_received ON github_webhook_deliveries (received_at)',
    'CREATE INDEX linear_webhook_deliveries_by_received ON linear_webhook_deliveries (received_at)',
    'CREATE INDEX slack_event_receipts_by_received ON slack_event_receipts (received_at)',
    'CREATE INDEX connector_host_proof_nonces_by_seen ON connector_host_proof_nonces (seen_at)',
    'CREATE INDEX web_sessions_by_expiry ON web_sessions (expires_at)',
    'CREATE INDEX remote_web_session_commands_by_session ON remote_web_session_commands (session_id, created_at)'
  ]
}
