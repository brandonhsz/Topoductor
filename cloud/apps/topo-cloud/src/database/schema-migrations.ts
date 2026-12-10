import type { Client } from '@libsql/client'

export type SchemaMigration = { id: string; statements: string[] }

// Append only: an applied migration never changes; a new change is a new entry.
export const SCHEMA_MIGRATIONS: SchemaMigration[] = [
  {
    id: '0001_accounts_and_desktop_auth',
    statements: [
      `CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        display_name TEXT,
        password_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE organizations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        personal_owner_user_id TEXT UNIQUE REFERENCES users(id),
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE memberships (
        org_id TEXT NOT NULL REFERENCES organizations(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        role TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (org_id, user_id)
      )`,
      `CREATE INDEX memberships_by_user ON memberships(user_id)`,
      `CREATE TABLE login_attempts (
        attempt_key TEXT PRIMARY KEY,
        window_started_at INTEGER NOT NULL,
        failures INTEGER NOT NULL
      )`,
      `CREATE TABLE web_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )`,
      `CREATE INDEX web_sessions_by_user ON web_sessions(user_id)`,
      `CREATE TABLE authorization_codes (
        code_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        org_id TEXT NOT NULL REFERENCES organizations(id),
        client_id TEXT NOT NULL,
        redirect_uri TEXT NOT NULL,
        code_challenge TEXT NOT NULL,
        nonce TEXT NOT NULL,
        state TEXT NOT NULL,
        local_profile_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        machine_label TEXT,
        machine_platform TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        consumed_at INTEGER
      )`,
      `CREATE TABLE desktop_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        active_org_id TEXT NOT NULL REFERENCES organizations(id),
        client_id TEXT NOT NULL,
        local_profile_id TEXT NOT NULL,
        machine_id TEXT,
        machine_label TEXT,
        machine_platform TEXT,
        signed_in_at INTEGER NOT NULL,
        last_used_at INTEGER NOT NULL,
        revoked_at INTEGER
      )`,
      `CREATE INDEX desktop_sessions_by_user ON desktop_sessions(user_id)`,
      `CREATE TABLE refresh_tokens (
        token_hash TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES desktop_sessions(id),
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        rotated_at INTEGER,
        successor_sealed TEXT
      )`,
      `CREATE INDEX refresh_tokens_by_session ON refresh_tokens(session_id)`,
      `CREATE TABLE access_tokens (
        token_hash TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES desktop_sessions(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )`,
      `CREATE INDEX access_tokens_by_session ON access_tokens(session_id)`,
      `CREATE INDEX access_tokens_by_expiry ON access_tokens(expires_at)`,
      `CREATE TABLE connector_tokens (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        machine_id TEXT NOT NULL,
        session_id TEXT NOT NULL REFERENCES desktop_sessions(id),
        host_key_verified INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )`,
      `CREATE INDEX connector_tokens_by_expiry ON connector_tokens(expires_at)`,
      `CREATE TABLE connector_host_keys (
        user_id TEXT NOT NULL REFERENCES users(id),
        machine_id TEXT NOT NULL,
        public_key TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, machine_id)
      )`,
      `CREATE TABLE connector_host_proof_nonces (
        nonce TEXT PRIMARY KEY,
        seen_at INTEGER NOT NULL
      )`,
      `CREATE TABLE server_sign_in_requests (
        id TEXT PRIMARY KEY,
        claim_token_hash TEXT NOT NULL,
        user_code TEXT NOT NULL UNIQUE,
        client_id TEXT NOT NULL,
        code_challenge TEXT NOT NULL,
        state TEXT NOT NULL,
        nonce TEXT NOT NULL,
        scope TEXT NOT NULL,
        machine_label TEXT NOT NULL,
        machine_platform TEXT NOT NULL,
        local_profile_id TEXT NOT NULL,
        move_context TEXT,
        status TEXT NOT NULL,
        approved_user_id TEXT REFERENCES users(id),
        approved_org_id TEXT REFERENCES organizations(id),
        interval_seconds INTEGER NOT NULL,
        last_polled_at INTEGER,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )`
    ]
  }
]

export async function applySchemaMigrations(
  client: Client,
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
