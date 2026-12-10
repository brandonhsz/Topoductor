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
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
