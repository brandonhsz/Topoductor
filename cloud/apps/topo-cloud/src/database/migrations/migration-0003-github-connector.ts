import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0003_GITHUB_CONNECTOR: SchemaMigration = {
  id: '0003_github_connector',
  statements: [
    // The Topo GitHub app's installations, as its installation webhooks and API reads report them.
    `CREATE TABLE github_installations (
        installation_id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        account_login TEXT NOT NULL,
        account_type TEXT NOT NULL,
        repository_selection TEXT NOT NULL,
        suspended_at INTEGER,
        deleted_at INTEGER,
        updated_at INTEGER NOT NULL
      )`,
    // A Topo account's GitHub users (many to many); tokens sealed under TOPO_CLOUD_SECRET_KEY.
    `CREATE TABLE github_links (
        user_id TEXT NOT NULL REFERENCES users(id),
        github_user_id TEXT NOT NULL,
        login TEXT NOT NULL,
        name TEXT NOT NULL,
        default_bot_id TEXT,
        tokens_sealed TEXT,
        installations_json TEXT NOT NULL,
        linked_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, github_user_id)
      )`,
    `CREATE INDEX github_links_by_github_user ON github_links(github_user_id)`,
    // One browser trip of POST /github/connect; a later start voids the account's earlier ones.
    `CREATE TABLE github_connect_trips (
        state_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        code_verifier TEXT NOT NULL,
        loopback_port INTEGER,
        loopback_nonce TEXT,
        switch_account INTEGER NOT NULL,
        add_access INTEGER NOT NULL,
        add_access_workspace TEXT,
        phase TEXT NOT NULL,
        identity_json TEXT,
        tokens_sealed TEXT,
        install_outcome TEXT,
        result_hash TEXT UNIQUE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        voided_at INTEGER,
        redeemed_at INTEGER
      )`,
    `CREATE INDEX github_connect_trips_by_user ON github_connect_trips(user_id, created_at)`,
    // X-GitHub-Delivery ids already taken, so a redelivery runs nothing twice.
    `CREATE TABLE github_webhook_deliveries (
        delivery_id TEXT PRIMARY KEY,
        event TEXT NOT NULL,
        received_at INTEGER NOT NULL
      )`,
    // A bot's conversation on one issue or pull request: where its replies go.
    `CREATE TABLE github_threads (
        external_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        machine_id TEXT NOT NULL,
        bot_id TEXT NOT NULL,
        installation_id TEXT NOT NULL,
        repo_id TEXT NOT NULL,
        repo_full_name TEXT NOT NULL,
        number INTEGER NOT NULL,
        kind TEXT NOT NULL,
        started INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    // A person's ask on GitHub, for telling them when its machine took it or never did.
    `CREATE TABLE github_requests (
        request_id TEXT PRIMARY KEY,
        external_id TEXT NOT NULL,
        comment_id TEXT,
        comment_kind TEXT NOT NULL,
        bot_name TEXT NOT NULL,
        restart_json TEXT,
        created_at INTEGER NOT NULL
      )`,
    // A replyId posts once: its retry gets the first answer back.
    `CREATE TABLE github_replies (
        user_id TEXT NOT NULL REFERENCES users(id),
        reply_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, reply_id)
      )`
  ]
}
