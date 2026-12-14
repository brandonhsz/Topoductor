import type { SchemaMigration } from '../schema-migrations'

export const MIGRATION_0004_SLACK_CONNECTOR: SchemaMigration = {
  id: '0004_slack_connector',
  statements: [
    // One app configuration token per (account, workspace), rotated before it expires. Its Slack
    // user made it and owns the bots its apps install.
    `CREATE TABLE slack_grants (
        user_id TEXT NOT NULL REFERENCES users(id),
        team_id TEXT NOT NULL,
        slack_user_id TEXT NOT NULL,
        access_sealed TEXT NOT NULL,
        refresh_sealed TEXT NOT NULL,
        access_expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, team_id)
      )`,
    // A bot's own Slack app in one workspace. app_key names it in its event, interactivity and
    // install URLs; grant_user_id is the account whose grant made it (a handoff's redeemer).
    `CREATE TABLE slack_bot_apps (
        app_key TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        bot_id TEXT NOT NULL,
        team_id TEXT NOT NULL,
        state TEXT NOT NULL,
        grant_user_id TEXT NOT NULL REFERENCES users(id),
        owner_slack_user_id TEXT NOT NULL,
        app_id TEXT,
        client_id TEXT,
        client_secret_sealed TEXT,
        signing_secret_sealed TEXT,
        manifest_rev INTEGER,
        install_state_hash TEXT,
        install_expires_at INTEGER,
        oauth_failure TEXT,
        bot_token_sealed TEXT,
        bot_refresh_sealed TEXT,
        bot_token_expires_at INTEGER,
        bot_user_id TEXT,
        installer_user_id TEXT,
        installer_name TEXT,
        team_name TEXT,
        avatar_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        removed_at INTEGER,
        UNIQUE (user_id, bot_id, team_id)
      )`,
    `CREATE INDEX slack_bot_apps_by_install_state ON slack_bot_apps(install_state_hash)`,
    `CREATE TABLE slack_handoffs (
        code_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        bot_id TEXT NOT NULL,
        team_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER
      )`,
    // Event ids an app's endpoint already took, so Slack's retries run once.
    `CREATE TABLE slack_event_receipts (
        app_key TEXT NOT NULL,
        event_id TEXT NOT NULL,
        received_at INTEGER NOT NULL,
        PRIMARY KEY (app_key, event_id)
      )`,
    // A thread (or DM) a bot was asked in: later messages there are sends to the same chat.
    `CREATE TABLE slack_threads (
        user_id TEXT NOT NULL REFERENCES users(id),
        external_id TEXT NOT NULL,
        machine_id TEXT NOT NULL,
        bot_id TEXT NOT NULL,
        app_key TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        thread_ts TEXT,
        started_at INTEGER NOT NULL,
        last_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, external_id)
      )`,
    // What a bot posted under an idempotency key (a reply's replyId, a post's postId).
    `CREATE TABLE slack_posts (
        app_key TEXT NOT NULL,
        post_key TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        ts TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (app_key, post_key)
      )`,
    // An approval or question card posted for a prompt; its buttons answer the prompt.
    `CREATE TABLE slack_prompt_cards (
        app_key TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        message_ts TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id),
        machine_id TEXT NOT NULL,
        external_id TEXT NOT NULL,
        prompt_id TEXT NOT NULL,
        prompt_json TEXT NOT NULL,
        state TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (app_key, channel_id, message_ts)
      )`,
    `CREATE UNIQUE INDEX slack_prompt_cards_by_prompt ON slack_prompt_cards(user_id, external_id, prompt_id)`,
    // Sign in with Slack: the account's one open trip, then its result until redeemed.
    `CREATE TABLE slack_connect_trips (
        user_id TEXT PRIMARY KEY REFERENCES users(id),
        state_hash TEXT NOT NULL UNIQUE,
        nonce TEXT NOT NULL,
        loopback_port INTEGER,
        loopback_nonce TEXT,
        result_hash TEXT,
        identity_json TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )`,
    `CREATE TABLE slack_links (
        user_id TEXT NOT NULL REFERENCES users(id),
        team_id TEXT NOT NULL,
        slack_user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        team_name TEXT NOT NULL,
        linked_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, team_id, slack_user_id)
      )`,
    `CREATE TABLE slack_access_requests (
        request_id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL REFERENCES users(id),
        bot_id TEXT NOT NULL,
        team_id TEXT NOT NULL,
        team_name TEXT NOT NULL,
        requester_id TEXT NOT NULL,
        requester_json TEXT NOT NULL,
        state TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        decided_at INTEGER
      )`,
    `CREATE UNIQUE INDEX slack_access_requests_open ON slack_access_requests(user_id, bot_id, team_id, requester_id)
        WHERE state = 'pending'`
  ]
}
