import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0002_CONNECTOR_CORE_AND_WEBHOOKS: SchemaMigration = {
  id: '0002_connector_core_and_webhooks',
  statements: [
    // One row per (account, install): its current hello and what the cloud has told it.
    `CREATE TABLE connector_hosts (
        user_id TEXT NOT NULL REFERENCES users(id),
        machine_id TEXT NOT NULL,
        hello_rev INTEGER NOT NULL,
        hello_at INTEGER NOT NULL,
        hello_json TEXT NOT NULL,
        triggers_json TEXT,
        triggers_truncated INTEGER,
        unread_hook_ids_json TEXT,
        events_seq INTEGER NOT NULL,
        unsettled_listed INTEGER NOT NULL,
        last_poll_at INTEGER,
        PRIMARY KEY (user_id, machine_id)
      )`,
    `CREATE TABLE connector_host_bots (
        user_id TEXT NOT NULL REFERENCES users(id),
        machine_id TEXT NOT NULL,
        bot_id TEXT NOT NULL,
        bot_json TEXT NOT NULL,
        PRIMARY KEY (user_id, machine_id, bot_id)
      )`,
    `CREATE INDEX connector_host_bots_by_bot ON connector_host_bots(user_id, bot_id)`,
    `CREATE TABLE connector_bot_pages (
        user_id TEXT NOT NULL REFERENCES users(id),
        machine_id TEXT NOT NULL,
        inventory_id TEXT NOT NULL,
        page_index INTEGER NOT NULL,
        pages INTEGER NOT NULL,
        bots_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, machine_id, inventory_id, page_index)
      )`,
    // seq is the delivery's wire seq: it only grows, so a host's queue is read in order.
    `CREATE TABLE connector_deliveries (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        delivery_id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id),
        machine_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        conversation_json TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        requires_features TEXT NOT NULL,
        requires_source TEXT,
        origin TEXT,
        origin_id TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        leased_until INTEGER,
        lease_count INTEGER NOT NULL DEFAULT 0,
        received_at INTEGER,
        settled_at INTEGER,
        outcome TEXT,
        result_json TEXT,
        UNIQUE (user_id, machine_id, delivery_id)
      )`,
    `CREATE INDEX connector_deliveries_open ON connector_deliveries(user_id, machine_id, settled_at, seq)`,
    `CREATE INDEX connector_deliveries_by_origin ON connector_deliveries(origin, origin_id)`,
    `CREATE TABLE connector_event_batches (
        user_id TEXT NOT NULL REFERENCES users(id),
        machine_id TEXT NOT NULL,
        hello_rev INTEGER NOT NULL,
        seq INTEGER NOT NULL,
        events_json TEXT NOT NULL,
        received_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, machine_id, hello_rev, seq)
      )`,
    `CREATE TABLE webhooks (
        hook_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        machine_id TEXT NOT NULL,
        automation_id TEXT NOT NULL,
        bot_id TEXT NOT NULL,
        state TEXT NOT NULL,
        epoch INTEGER NOT NULL,
        key_generation INTEGER NOT NULL,
        key_hash TEXT NOT NULL,
        key_sealed TEXT NOT NULL,
        previous_key_hash TEXT,
        previous_key_expires_at INTEGER,
        adapter TEXT,
        secret_sealed TEXT,
        rule_json TEXT,
        run_cap INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        orphaned_at INTEGER,
        deleted_at INTEGER
      )`,
    `CREATE INDEX webhooks_by_host ON webhooks(user_id, machine_id)`,
    `CREATE INDEX webhooks_by_user_created ON webhooks(user_id, created_at)`,
    // A repeated operationId gets the first answer back.
    `CREATE TABLE webhook_operations (
        user_id TEXT NOT NULL REFERENCES users(id),
        operation_key TEXT NOT NULL,
        hook_id TEXT NOT NULL,
        answer_sealed TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, operation_key)
      )`,
    `CREATE TABLE webhook_tombstones (
        user_id TEXT NOT NULL REFERENCES users(id),
        machine_id TEXT NOT NULL,
        hook_id TEXT NOT NULL,
        deleted_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, machine_id, hook_id)
      )`,
    `CREATE TABLE webhook_calls (
        call_id TEXT PRIMARY KEY,
        hook_id TEXT NOT NULL REFERENCES webhooks(hook_id),
        user_id TEXT NOT NULL REFERENCES users(id),
        machine_id TEXT NOT NULL,
        received_at INTEGER NOT NULL,
        state TEXT NOT NULL,
        reason TEXT,
        sample INTEGER NOT NULL,
        epoch INTEGER NOT NULL,
        subject TEXT,
        dedupe_key TEXT,
        signature_valid INTEGER NOT NULL,
        envelope_json TEXT,
        run_id TEXT,
        started_at INTEGER,
        settled_at INTEGER
      )`,
    `CREATE INDEX webhook_calls_by_hook ON webhook_calls(hook_id, received_at)`,
    `CREATE INDEX webhook_calls_by_user ON webhook_calls(user_id, received_at)`,
    `CREATE INDEX webhook_calls_by_user_started ON webhook_calls(user_id, started_at)`,
    `CREATE UNIQUE INDEX webhook_calls_dedupe ON webhook_calls(hook_id, dedupe_key)
        WHERE dedupe_key IS NOT NULL`,
    // Refused, over-budget and duplicate requests, counted per hook and minute.
    `CREATE TABLE webhook_call_tallies (
        hook_id TEXT NOT NULL REFERENCES webhooks(hook_id),
        kind TEXT NOT NULL,
        minute INTEGER NOT NULL,
        count INTEGER NOT NULL,
        PRIMARY KEY (hook_id, kind, minute)
      )`
  ]
}
