import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0007_ARTIFACTS: SchemaMigration = {
  id: '0007_artifacts',
  statements: [
    // Shared HTML/Markdown files (desktop `/v1/artifacts`, public `/a/<slug>`).
    `CREATE TABLE artifacts (
        slug TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        org_id TEXT NOT NULL,
        title TEXT,
        original_file_name TEXT,
        source_content_type TEXT NOT NULL,
        content TEXT NOT NULL,
        rendered_html TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        edit_token_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        deleted_at INTEGER
      )`,
    'CREATE INDEX artifacts_owner ON artifacts (owner_user_id, created_at)',
    // Why the edit token is kept: a replayed create must hand back the same token it first issued.
    `CREATE TABLE artifact_create_replays (
        owner_user_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        slug TEXT NOT NULL,
        edit_token TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (owner_user_id, idempotency_key)
      )`
  ]
}
