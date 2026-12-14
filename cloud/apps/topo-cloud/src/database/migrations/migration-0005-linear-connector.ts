import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0005_LINEAR_CONNECTOR: SchemaMigration = {
  id: '0005_linear_connector',
  statements: [
    // A Linear workspace Topo's app is installed in (actor=app): its app user and sealed tokens.
    `CREATE TABLE linear_workspaces (
        workspace_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        url_key TEXT NOT NULL,
        app_user_id TEXT,
        token_sealed TEXT,
        scopes TEXT,
        installed_by_user_id TEXT,
        installed_at INTEGER,
        uninstalled_at INTEGER,
        updated_at INTEGER NOT NULL
      )`,
    // The Linear person an account is in each workspace, proven by a connect trip.
    `CREATE TABLE linear_user_links (
        user_id TEXT NOT NULL REFERENCES users(id),
        workspace_id TEXT NOT NULL,
        linear_user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        handle TEXT NOT NULL,
        email TEXT,
        default_bot_id TEXT,
        linked_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, workspace_id)
      )`,
    `CREATE INDEX linear_user_links_by_person ON linear_user_links(workspace_id, linear_user_id)`,
    // One browser trip: Linear sign-in, maybe the app's install, then a one-time result code.
    `CREATE TABLE linear_connect_trips (
        state_hash TEXT PRIMARY KEY,
        user_id TEXT REFERENCES users(id),
        stage TEXT NOT NULL,
        verifier_sealed TEXT,
        loopback_port INTEGER,
        loopback_nonce TEXT,
        login_key TEXT,
        switch_account INTEGER NOT NULL,
        identity_json TEXT,
        login_sealed TEXT,
        result_hash TEXT UNIQUE,
        answer_sealed TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        redeemed_at INTEGER
      )`,
    `CREATE INDEX linear_connect_trips_by_user ON linear_connect_trips(user_id)`,
    // Linear-Delivery ids already taken, so a retried webhook acts once.
    `CREATE TABLE linear_webhook_deliveries (
        delivery_id TEXT PRIMARY KEY,
        received_at INTEGER NOT NULL
      )`,
    // A conversation the cloud opened for a bot: an agent session, or an issue's comments.
    `CREATE TABLE linear_conversations (
        user_id TEXT NOT NULL REFERENCES users(id),
        external_id TEXT NOT NULL,
        machine_id TEXT NOT NULL,
        bot_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        issue_id TEXT NOT NULL,
        issue_key TEXT NOT NULL,
        agent_session_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, external_id)
      )`,
    `CREATE INDEX linear_conversations_by_session ON linear_conversations(agent_session_id)`,
    // What a reply or comment posted, by its retry key, so a retry answers the same.
    `CREATE TABLE linear_posts (
        user_id TEXT NOT NULL REFERENCES users(id),
        post_key TEXT NOT NULL,
        message_id TEXT NOT NULL,
        url TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, post_key)
      )`,
    `CREATE TABLE linear_access_requests (
        request_id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        owner_user_id TEXT NOT NULL REFERENCES users(id),
        bot_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        workspace_name TEXT NOT NULL,
        requester_id TEXT NOT NULL,
        requester_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        decided_at INTEGER,
        decision TEXT
      )`,
    `CREATE INDEX linear_access_requests_by_owner ON linear_access_requests(owner_user_id, created_at)`
  ]
}
