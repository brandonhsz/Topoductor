import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0013_ACCOUNT_DEVICES: SchemaMigration = {
  id: '0013_account_devices',
  statements: [
    // Every signed-in device of an account, as its last poll described it. A desktop or server is
    // also a host the others reach over Relay; a phone only reaches them.
    `CREATE TABLE account_devices (
        user_id TEXT NOT NULL,
        machine_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        label TEXT NOT NULL,
        platform TEXT NOT NULL,
        topo_version TEXT NOT NULL,
        device_public_key TEXT NOT NULL,
        seal_public_key TEXT NOT NULL,
        host_public_key TEXT,
        relay_host_id TEXT,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        revoked_at INTEGER,
        PRIMARY KEY (user_id, machine_id)
      )`,
    // Sealed offers are opaque here: only the requester's seal key opens them.
    `CREATE TABLE account_device_offer_requests (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        host_machine_id TEXT NOT NULL,
        requester_machine_id TEXT NOT NULL,
        device_public_key TEXT NOT NULL,
        seal_public_key TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        leased_at INTEGER,
        completed_at INTEGER,
        sealed_offer TEXT,
        error TEXT
      )`,
    'CREATE INDEX account_device_offer_requests_by_host ON account_device_offer_requests (user_id, host_machine_id, completed_at)',
    'CREATE INDEX account_device_offer_requests_by_requester ON account_device_offer_requests (user_id, requester_machine_id, completed_at)'
  ]
}
