import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0008_PACKAGES: SchemaMigration = {
  id: '0008_packages',
  statements: [
    // Bytes kept in Turso, split so no row nears a request limit (stored-blobs.ts).
    `CREATE TABLE stored_blobs (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    `CREATE TABLE stored_blob_chunks (
        blob_id TEXT NOT NULL,
        idx INTEGER NOT NULL,
        data BLOB NOT NULL,
        PRIMARY KEY (blob_id, idx)
      )`,
    // Shared skills, skill bundles and Topos (desktop /v1/skill-packages, /v1/bot-packages).
    `CREATE TABLE packages (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        org_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        deleted_at INTEGER
      )`,
    'CREATE INDEX packages_owner_name ON packages (owner_user_id, name)',
    `CREATE TABLE package_versions (
        package_id TEXT NOT NULL,
        version_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        package_digest TEXT NOT NULL,
        archive_sha256 TEXT NOT NULL,
        compressed_bytes INTEGER NOT NULL,
        blob_id TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        release_notes TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (package_id, version_id)
      )`,
    `CREATE TABLE package_uploads (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        org_id TEXT NOT NULL,
        idempotency_key TEXT,
        expected_sha256 TEXT NOT NULL,
        expected_bytes INTEGER NOT NULL,
        upload_token_hash TEXT NOT NULL,
        blob_id TEXT,
        package_id TEXT,
        version_id TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )`,
    'CREATE UNIQUE INDEX package_uploads_idempotency ON package_uploads (owner_user_id, idempotency_key)',
    `CREATE TABLE package_shares (
        id TEXT PRIMARY KEY,
        package_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        owner_user_id TEXT NOT NULL,
        pinned_version_id TEXT,
        canonical INTEGER NOT NULL DEFAULT 0,
        idempotency_key TEXT,
        created_at INTEGER NOT NULL,
        revoked_at INTEGER
      )`,
    'CREATE INDEX package_shares_owner ON package_shares (owner_user_id, kind)',
    'CREATE INDEX package_shares_package ON package_shares (package_id)',
    `CREATE TABLE package_download_grants (
        token_hash TEXT PRIMARY KEY,
        package_id TEXT NOT NULL,
        version_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      )`
  ]
}
