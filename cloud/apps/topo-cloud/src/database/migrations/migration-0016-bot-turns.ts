import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0016_BOT_TURNS: SchemaMigration = {
  id: '0016_bot_turns',
  statements: [
    // Which of an account's hosts runs a bot that lives on several. `turn` only grows, so a host that
    // slept through a handover can tell its own turn is over.
    `CREATE TABLE bot_turns (
        user_id TEXT NOT NULL,
        mirror_id TEXT NOT NULL,
        turn INTEGER NOT NULL,
        holder_machine_id TEXT NOT NULL,
        renewed_at INTEGER NOT NULL,
        takeover_after_ms INTEGER NOT NULL,
        working INTEGER NOT NULL,
        revision INTEGER NOT NULL,
        offered_to TEXT,
        PRIMARY KEY (user_id, mirror_id)
      )`,
    `CREATE TABLE bot_turn_hosts (
        user_id TEXT NOT NULL,
        mirror_id TEXT NOT NULL,
        machine_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        synced_revision INTEGER NOT NULL,
        seen_at INTEGER,
        PRIMARY KEY (user_id, mirror_id, machine_id)
      )`
  ]
}
