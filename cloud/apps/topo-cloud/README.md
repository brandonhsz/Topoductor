# Topo Cloud (self-hosted)

The sign-in service the Topo desktop talks to in place of `login.onorca.dev`: accounts with email
and password, the desktop's OAuth-style sign-in (authorization code + PKCE), server sign-in for
headless hosts, and connector tokens. Next.js (App Router, Node runtime) on
[your own Windows PC](#run-it-on-your-own-windows-pc) or Vercel, with Turso (libSQL) as the database.
It also runs the connector (each host's hello, poll, acks and events) and bot automation webhooks,
and connects GitHub, Slack and Linear as producers on the same delivery queue
([Sources](#sources-github-slack-and-linear)).

## Environment

| Variable | Where | Purpose |
| --- | --- | --- |
| `TURSO_DATABASE_URL` | production (required) | `libsql://<db>-<org>.turso.io`. Unset in development: `file:.data/topo-cloud.db`. |
| `TURSO_AUTH_TOKEN` | production | Token from `turso db tokens create`. |
| `TOPO_DATABASE_STANDBY_URL`, `TOPO_DATABASE_STANDBY_SECRET` | optional | The copy on Fly that serves while Turso is down ([apps/database-standby](../database-standby/README.md)). Set both, or neither for Turso alone. |
| `TOPO_CLOUD_PUBLIC_URL` | production (recommended) | The public origin, e.g. `https://cloud.example.com`. It becomes the server sign-in links and the hosted code page's redirect URI. Without it the request's `Host` is used. |
| `TOPO_CLOUD_AUTO_MIGRATE` | optional | `1` applies pending migrations on the first request in production too; `0` turns that off in development. |
| `TOPO_CLOUD_SECRET_KEY` | required for webhooks and every source | 32 bytes in base64 or hex (`openssl rand -base64 32`). Seals webhook keys and signing secrets (AES-256-GCM). Unset or malformed: hello answers don't list `webhooks` and the webhook routes answer `503 webhooks_unavailable`. Changing it makes existing keys unrevealable and secrets unreadable. |
| `TOPO_CLOUD_WEBHOOKS` | optional | `0` switches webhooks off. |
| `TOPO_RELAY_SIGNING_KEY` | for the phone relay | P-256 private key, PKCS#8 PEM (`openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256`). Signs `/v1/desktop/auth/relay-token` and turns on `relay.use`; its public half is `GET /v1/relay/jwks`, which the relay Worker takes as `RELAY_CLOUD_JWKS`. Unset: relay tokens answer `503 relay_not_configured`. `TOPO_RELAY_ISSUER` (default `topo-cloud-relay`) and `TOPO_RELAY_AUDIENCE` (default `topo-relay`) must match the Worker. |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET` | for GitHub | The Topo GitHub app ([docs/github-app-setup.md](docs/github-app-setup.md)). GitHub is on only when all six and `TOPO_CLOUD_SECRET_KEY` are set; otherwise every GitHub route answers a bare `404`. |
| `TOPO_CLOUD_GITHUB` | optional | `0` switches GitHub off. |
| `TOPO_GITHUB_MENTION` | optional | Another `@name` that asks a bot, beside `@topo-bots` and `@<slug>`. |
| `TOPO_CLOUD_SLACK` | optional | `0` switches Slack off. Slack also needs `TOPO_CLOUD_SECRET_KEY` and `TOPO_CLOUD_PUBLIC_URL`; see [docs/slack-setup.md](docs/slack-setup.md). |
| `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` | optional | The Sign in with Slack app. Unset: Sign in with Slack is off. |
| `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET`, `LINEAR_WEBHOOK_SECRET` | optional | The Linear OAuth app (actor=app). With all three and `TOPO_CLOUD_SECRET_KEY` set, Linear is on; otherwise every Linear route answers a bare `404`. See [docs/linear-setup.md](docs/linear-setup.md). |
| `TOPO_CLOUD_LINEAR` | optional | `0` switches Linear off. |
| `TOPO_CONNECTOR_POLL_HOLD_MS` | optional | How long an empty poll is held, checking for work. Default `8000`, at most `25000`. |
| `TOPO_CONNECTOR_POLL_CHECK_MS` | optional | How often a held poll checks for work. Default `1000`. |
| `TOPO_CONNECTOR_POLL_PAUSE_MS` | optional | The `pausedForMs` an empty poll answers with: how long the desktop waits before polling again. Default `5000`; `0` sends none. |
| `TOPO_WEB_SESSIONS_POLL_HOLD_MS` | optional | How long an empty web-session host poll is held. Default `8000`, at most `25000`. |
| `TOPO_WEB_SESSIONS_POLL_PAUSE_MS` | optional | The `pausedForMs` an empty web-session poll answers with. Default `4000`; `0` sends none. |

## Run locally

From `cloud/`:

```sh
pnpm install
pnpm --filter @topo-cloud/topo-cloud dev      # http://localhost:3000, SQLite in .data/
pnpm --filter @topo-cloud/topo-cloud test
pnpm --filter @topo-cloud/topo-cloud typecheck
```

In development, migrations run on the first request. `pnpm db:migrate` (from this folder) applies
them explicitly, against whatever `TURSO_DATABASE_URL` points at.

`test/desktop-client-contract.test.ts` drives the desktop's own client code
(`src/main/topo-profiles/cloud-auth`, the server sign-in requests, the connector host key)
against these routes, and `test/desktop-connector-contract.test.ts` drives its connector and webhook
client (`connector-transport`, `connector-hello`, `connector-triggers`, `webhook-cloud-routes`,
`connector-poll-control`) through hello → mint → live rule → a caller's POST → poll → acks →
envelope → start. `test/desktop-github-contract.test.ts`, `test/desktop-slack-contract.test.ts` and
`test/desktop-linear-contract.test.ts` drive its GitHub, Slack and Linear code (connect, hello,
triggers, replies, actions) against fakes of each service (`test/github-test-app.ts`,
`test/fake-slack.ts`, `test/fake-linear.ts`). They run when the repository root has its
dependencies installed (`pnpm install` at the root) and skip otherwise, as in cloud-only CI.

## Create the Turso database

```sh
turso db create topo-cloud
turso db show topo-cloud --url               # TURSO_DATABASE_URL
turso db tokens create topo-cloud            # TURSO_AUTH_TOKEN
TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... pnpm db:migrate
```

Run `pnpm db:migrate` before deploying a version that adds a migration
(`src/database/schema-migrations.ts`, append only), or set `TOPO_CLOUD_AUTO_MIGRATE=1`.

## Deploy to Vercel

1. Import the repository and set **Root Directory** to `cloud/apps/topo-cloud`. Vercel detects
   Next.js and installs from the `cloud/` pnpm workspace (`next.config.mjs` pins the tracing
   root there).
2. Add `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` and `TOPO_CLOUD_PUBLIC_URL` to the Production
   environment.
3. Deploy, then check `GET https://<your-domain>/v1/desktop/auth/clients/topo-desktop` → `200`.

`pnpm build` first builds `@topo-cloud/connector-contract` (and the `push-contract` it uses) into
their `dist/`, which this app imports; `pnpm typecheck` and `pnpm test` build them only when missing.

`next build` skips its own type check because it can't run TypeScript 7; `pnpm typecheck`
(`tsc --noEmit`) is the check.

## Run it on your own Windows PC

For one owner whose devices share a Tailscale network, with no hosting bill. The PC has to stay on:
while it is off, nobody can sign in and queued work waits.

| Who asks | How it gets there | What it may open |
| --- | --- | --- |
| A device in the tailnet | Tailscale's split DNS gives the PC's address; Caddy answers with a Let's Encrypt certificate | Everything |
| Anyone else | Public DNS → the login door (a Cloudflare Pages worker) → Tailscale Funnel → Caddy's gate | Signing in, staying signed in and relay tokens; the rest answers `503` |

The gate's list is in [`self-host/Caddyfile`](self-host/Caddyfile). It answers `503` rather than
`401` or `404`, which would sign apps out or make them forget queued work. Accounts can only be
created from inside the tailnet.

1. Build the release on Windows x64 (it carries that platform's database driver), then zip the
   folder's contents under a new name each time:

   ```powershell
   $env:TOPO_CLOUD_SELF_HOST_BUILD = '1'; pnpm build
   node scripts/package-self-host-release.mjs ../topo-cloud-release
   ```

2. With `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` and `TOPO_PUSH_VAPID_PUBLIC_KEY` set, write the
   settings once: `node self-host/write-production-env.mjs topo-cloud.env https://cloud.example.com`.
   They hold new signing and sealing keys, so anything sealed on an earlier host has to be set up
   again.
3. On the PC, in an elevated PowerShell with Node installed and Tailscale connected:

   ```powershell
   Set-ExecutionPolicy -Scope Process RemoteSigned
   self-host\install-windows-service.ps1 -ReleaseZip topo-cloud-1.zip -EnvFile topo-cloud.env
   self-host\install-windows-front.ps1 -CloudHost cloud.example.com
   ```

   To update, run the first one again with a new zip and no `-EnvFile`. While trying things out,
   give the second one Let's Encrypt's staging directory (`-AcmeDirectory`).
4. Deploy [`self-host/login-door`](self-host/login-door) with `GATE_ORIGIN` set to the PC's Funnel
   address on port 8443 and the secret `DOOR_KEY` from
   `C:\ProgramData\TopoCloud\front\door.env`. Set the project to fail closed, add the domain to it,
   then point the domain's `CNAME` at it. The certificate is issued through the door, so it only
   arrives after this step.
5. In Tailscale's admin console, under DNS, add the PC's Tailscale address as a nameserver
   restricted to that one domain.
6. Add the key from the new `GET /v1/relay/jwks` to the relay's `RELAY_CLOUD_JWKS`.

Apps that were open during the move keep their old connection, and so the old server, until they
restart.

## Point the desktop at it

Packaged builds bake the URLs in at build time, like `TOPO_SOLO_RELAY_URL`:

```sh
TOPO_CLOUD_API_URL=https://cloud.example.com \
TOPO_CONNECTOR_URL=https://cloud.example.com \
pnpm run build:desktop
```

In CI, set the repository variables `TOPO_CLOUD_API_URL` and `TOPO_CONNECTOR_URL`; the release
workflows pass them to the build. Both must be https. Unset, builds keep Topo Cloud
(`login.onorca.dev`, `connector.orca.dev`). The baked API URL also becomes the only site whose server
sign-in pages the desktop accepts.

For an unpackaged dev run, use environment overrides instead (loopback http allowed):

```sh
TOPO_CLOUD_API_URL=http://127.0.0.1:3000 TOPO_CLOUD_CLIENT_ID=topo-desktop \
TOPO_CONNECTOR_URL=http://127.0.0.1:3000 pnpm dev
```

## What it serves

Desktop JSON routes (POST, JSON in and out, `{ error }` on failure, never a redirect):

- `/v1/desktop/auth/session` — code + PKCE verifier → session
- `/v1/desktop/auth/refresh` — rotates the refresh token. A replay of the previous token within
  60 s gets the same successor; later reuse revokes the session. `401 invalid_refresh_token`
  signs the desktop out.
- `/v1/desktop/auth/capabilities`, `/org`, `/profile`, `/logout` — bearer access token
- `/v1/desktop/auth/connector-token` — 5-minute connector token for `(user, machineId)`,
  with the Ed25519 host-key proof
- `GET /v1/desktop/auth/clients/:clientId` — 200 for `topo-desktop`, `orca-server`, `topo-server`
- `/v1/server-sign-in/requests`, `/requests/poll`, `/requests/close` — headless host sign-in
- `/v1/account-devices/poll`, `/offer-requests`, `/results`, `/revoke` — every signed-in device of
  an account links to the others over Relay: hosts answer offer requests with a Relay invite sealed
  to the requester's key; the cloud only lists the account's device keys and carries sealed offers.
  `TOPO_ACCOUNT_DEVICES_POLL_HOLD_MS` / `_PAUSE_MS` tune the poll like the web-session ones.

Browser pages: `GET /v1/desktop/auth/authorize` (only loopback `http://127.0.0.1|localhost|[::1]:*/auth/callback`
redirects, or this site's `/v1/desktop/auth/server-sign-in/code`), `/sign-in`, `/sign-up`,
`/authorize` (consent when already signed in), `/server-sign-in` (approve a host),
`/account` (sign out here or on every device).

Connector routes (`Authorization: Bearer <connector token>`; a 401 makes the desktop mint once
more; anything sent under an older hello revision gets `409 hello_required`):

- `PUT /v1/connector/hello` → `{ helloRev, features, webhookTombstones? }`, never a wake offer.
  `features` is `bots.pages`, `webhooks` and what the sources that are on serve
  ([Hello features](#hello-features)). Stores the host's description, features, sources, bots and trigger rules.
- `PUT /v1/connector/bot-pages` → 204: stages a page of a host with more than 20 bots.
- `POST /v1/connector/poll` → `{ v, serverNow, holdMs, unsettled?, deliveries, control? }`.
- `POST /v1/connector/acks`, `POST /v1/connector/events` → 204.
- Webhooks (shapes in `connector-contract/src/webhook-routes.ts`): `POST`/`GET /v1/connector/webhooks`,
  `GET`/`DELETE …/:hookId`, `PUT …/state`, `POST …/reveal`, `POST …/rotate`, `PUT …/secret`,
  `POST …/sample`, `GET …/calls`, `GET /v1/connector/webhook-calls/:callId/envelope`,
  `POST …/:callId/start`.
- GitHub, Slack and Linear: [Sources](#sources-github-slack-and-linear).

Public: `POST /hooks/:hookId` (key as `Authorization: Bearer topowh_…`) and
`POST /hooks/:hookId/:key` → `{ callId, status: queued | ignored | duplicate | paused }`, or
`401 invalid_key | invalid_signature`, `413`, `429 over_budget`, `404`.

Capability flags live in `src/auth/cloud-capability-flags.ts`. Webhooks need no flag: the desktop
turns them on from the hello answer's `webhooks` feature (`src/main/webhooks/webhook-host-service.ts`),
and says "Topo Cloud doesn't support webhooks yet" only while an answer leaves it out. Tokens are random and opaque; the
database keeps only their SHA-256 hashes. Passwords use scrypt with a per-user salt. Sign-in
failures are limited to 10 per 15 minutes per email and IP.

Phase 2 builds on `requireDesktopCaller` / `resolveAccessToken` (`src/auth/access-token-auth.ts`)
and `resolveConnectorToken` (`src/connector/connector-tokens.ts`).

## Polling and latency

The desktop holds one poll at a time and waits out a `pausedForMs` before the next
(`src/main/connector-cloud/connector-poll-control.ts`). A function can't hold a poll for the
desktop's 50 s cheaply, so an empty poll is held `TOPO_CONNECTOR_POLL_HOLD_MS` (8 s), checking the
queue every `TOPO_CONNECTOR_POLL_CHECK_MS` (1 s), and answered with `pausedForMs`
(`TOPO_CONNECTOR_POLL_PAUSE_MS`, 5 s). A poll with work answers at once and has no pause, so the next
one follows immediately. Work queued at any moment reaches a connected desktop within about
max(check, pause) + two round trips: about 5–6 s with the defaults. Each host costs about 8 s of function time every ~13 s while connected; raise the
pause to trade latency for cost. Both stay far under the desktop's 70 s poll timeout and the route's
`maxDuration` (60 s).

## The delivery queue (for later sources)

Every source hands work to a host through one queue (`src/connector/connector-delivery-queue.ts`):

```ts
await enqueueDelivery({
  userId, machineId,                 // the host: see hostsWithBot / readHostHello below
  deliveryId,                        // stable per event: a repeat is ignored (dedupe for free)
  kind: 'start' | 'send' | 'trigger' | 'pr_event' | …,
  conversation: { source: 'github', externalId },
  expiresAt,                         // how long it may wait for the host (≤ 24 h)
  fields: { … },                     // the kind's own wire fields, as delivery-messages.ts has them
  requiresFeatures: ['prEvents'],    // machine features its hello must list, or it waits
  requiresSource: 'github',          // a source its hello must list, or null (webhooks: null)
  origin: { kind: 'github_event', id }  // optional: told on received / settled / expired
})
```

The draft is checked against the contract's `ConnectorDeliverySchema` before it is stored, so a
source can't queue something a machine can't read. Polls lease deliveries in `seq` order (at most
20 or 8 MiB per poll, each with at least 15 s left), resend an unreceived one under the same id
after `leaseMs` (30 s), keep a received one until its `done` ack (first done wins) and list it as
`unsettled` on the first poll after each hello, and expire one no host took by `expiresAt` (plus
30 s once leased). To hear how a delivery ended, add a kind to `connector-delivery-origins.ts` with
`received(id)` and `settled(id, settlement)`; `settlement` is the host's result
(`accepted | refused | unknown | expired | unsupported`) or the queue's `expired`, `lapsed` (received,
never settled, a day past its deadline) or `cancelled` (`cancelDelivery`, for work withdrawn before
the host received it). Webhook calls (`src/webhooks/webhook-calls.ts`) are the first producer.

To route, read what a host's current hello said (`src/connector/connector-hosts.ts`):

- `hostsWithBot(userId, botId)` → the machines whose last hello listed that bot.
- `readHostHello(userId, machineId)` → `{ helloRev, features, sources, promptKinds, triggers,
  triggersTruncated, unreadHookIds, hostName, platform, runtime, topoVersion, … }`. `triggers` is the
  hello's rules as the contract's `readHelloTriggers` read them (null when it sent none); match a
  source's event against them with the contract's `matchesTrigger`.
- `readHostBots(userId, machineId)` → the bots, as `ConnectorBot`s.

Event batches (`POST /v1/connector/events`) are kept per host for a day in
`connector_event_batches`, readable events only, for reply events and snapshots.

## Web sessions

`/sessions` lets a signed-in person turn on a temporary Topo session on one of their hosts and work
in it from any browser. Hosts appear once they poll: a host polls only when its owner turned on
**Settings → Remote Topo Servers → Sesiones web desde Topo Cloud** and it is signed in to Topo Cloud.
Migration `0008_cloud_web_sessions` adds `web_session_hosts`, `remote_web_sessions` and
`remote_web_session_commands`.

1. The browser makes a P-256 key (private half never leaves the tab) and `POST /web/sessions`
   `{ machineId, ttlMinutes, browserPublicKey }`; the cloud stores a session and an `open` command.
2. The host's `POST /v1/web-sessions/host/poll` (desktop access token, held like the connector poll)
   leases the command, opens a tunnel, mints a short-lived pairing offer and seals
   `{ webClientUrl, expiresAt }` to the browser key (ECDH P-256 → HKDF-SHA256 with salt
   `topo-cloud-web-session-v1` and the command id as info → AES-256-GCM). It posts the sealed offer
   to `POST /v1/web-sessions/host/results`.
3. The browser polls `GET /web/sessions/commands/<id>`, opens the seal and navigates to the host's
   web client. The cloud only ever stores the sealed string, so it never sees a pairing token.
4. `POST /web/sessions/<id>/open` mints a fresh offer for another tab; `POST /web/sessions/<id>/stop`
   queues a `stop` (or ends the session at once when the host has been offline for 45 s). A session
   past its `expires_at` counts as stopped everywhere, and a poll that lists a session the cloud ended
   or never knew gets a synthetic `reconcile-<id>` stop. At most 5 live sessions per account.

## Webhooks

A host mints a hook for one of its automations (`pending`), and the hook goes `live` once a hello
lists its rule `wh-<hookId>`. A live hook whose rule a hello shows gone (`helloShowsHookRuleGone`) is
`orphaned`, as is a pending one no hello listed within 10 minutes; an orphan a day old is deleted and
listed in every hello answer's `webhookTombstones` for 30 days. Pausing, deleting and a stop-now
rotation raise the hook's `epoch` and cancel its calls not yet started.

Keys are `topowh_` + 43 base64url characters, kept as a SHA-256 hash (checked in constant time)
and sealed under `TOPO_CLOUD_SECRET_KEY` so `reveal` can return it. A rotation keeps the previous key
working for 24 h unless `stopNow`. Signing secrets are sealed too; `standard` (Standard Webhooks),
`github`, `sentry`, `linear`, `pagerduty` and `stripe` signatures are checked over the raw body, with
5 minutes' tolerance where the sender signs a timestamp.

A caller's request is checked in this order: hook exists, key, body ≤ 1 MiB, adapter signature,
parseable (depth ≤ 128, ≤ 100 000 nodes), duplicate (the sender's delivery id or `Idempotency-Key`),
hook state, the rule's filters (the contract's `matchesWebhookCall`, on the scrubbed body), then
200 admitted calls per hook and 300 per account per rolling hour (`429 over_budget`). The stored
envelope drops credential, cookie, signature and proxy headers and replaces the hook's key anywhere
it appears; bodies over 256 KiB are kept cut, as text. Envelopes are kept 7 days, call rows 30.
The run start (`…/start`) is granted once per call under the same caps, or answered
`{ started: false, retryAt }`. Refusal bursts and a reached cap send the host one `webhook_notice`
an hour.

## Sources: GitHub, Slack and Linear

Each source is on only while its settings and `TOPO_CLOUD_SECRET_KEY` are set, and off with its
switch (`TOPO_CLOUD_GITHUB=0`, `TOPO_CLOUD_SLACK=0`, `TOPO_CLOUD_LINEAR=0`). A source that is off
answers its own routes as the desktop reads "off" (GitHub and Linear a bare `404`, Slack
`503 slack_unavailable`), takes none of the shared routes and adds no hello feature.

The routes every source shares dispatch by source through one table,
`src/connector/connector-source-handlers.ts`, with source-blind route files
(`src/connector/connector-source-routes.ts`):

- `POST /v1/connector/replies` → the conversation's source; `404 not_this_hosts_thread` when no
  source that is on takes it.
- `POST /v1/connector/actions` → the ref's source; input that is no ref goes to the source that
  claims it (a GitHub `owner/name#12`, a Slack `#name` or link, a Linear `ENG-42` or link), even while
  that source is off, so it is refused as that source's; else the run's conversation's source. A bare
  `find` no source claims ("ENG", "general") asks every source that is on and lists all their
  matches; it is refused only when every source refused. `capabilities` and `places` without a ref
  merge every source's answer, one failing source leaving the others'. A bot the calling machine
  doesn't host is refused `unknown_bot`.
- `GET /v1/connector/links`, `DELETE /v1/connector/links/:source/:workspaceId/:userId` (204, or
  `404 not_linked`).
- `GET /v1/connector/access-requests`, `POST …/redeem` (`409 expired` when no source has the
  token), `POST …/:requestId/decision` (Slack and Linear).
- `POST /v1/connector/bots/:botId/posts` (Slack: a body with `channelId`),
  `PUT /v1/connector/bots/:botId/avatar` (every source that shows the bot's picture), and each
  source's part of `POST /v1/connector/events`.

### Hello features

Each source declares what it serves (`github-cloud-features.ts`, `SLACK_CLOUD_FEATURES` in
`slack-config.ts`, `linear-cloud-features.ts`), and `src/connector/connector-cloud-features.ts`
lists:

- the shared features, `actions`, `refs`, `places`, `triggers.people`, `triggers.except` and
  `triggers.inThread`, only while every source that is on serves them, since the desktop applies
  each to every source at once (`refs` rewrites every rule's places and subjects as refs through
  `find` with `of`; `places` allows a whole workspace as a rule's place and the CLI's `places`); and
- each source's own features while it is on.

| Source | Shared features it serves | Its own |
| --- | --- | --- |
| GitHub | all six | `review`, `triggers.own`, `triggers.github2`, `triggers.workflows`, `triggers.ci_finished` |
| Slack | all six | `slack.teams`, `sends.mentioned` |
| Linear | all six | `triggers.project` (project= is saved only as a ref, so it needs `refs`) |

All three resolve refs: `find` with `of: place | subject | project` answers refs marked `exact`
with the older key (`owner/name`, a channel id, a team key), and every trigger event carries the
matching `inRef`, `subjectRef` (and Linear's `projectRef`) for the contract's `matchesTrigger`.

### GitHub

One GitHub App per cloud ([docs/github-app-setup.md](docs/github-app-setup.md)). Installation tokens
come from an RS256 app JWT (issuer: the client ID) and are cached until 5 minutes before they expire;
people sign in with the app's OAuth web flow (PKCE), and their tokens are sealed under
`TOPO_CLOUD_SECRET_KEY`.

Connector routes (connector token): `GET /v1/connector/github/state`, `POST …/connect`,
`POST …/connect/redeem`, `DELETE …/link[?userId=]`, `PUT …/default-bot`, `GET …/users?q=`. Public:
`GET /v1/github/callback` (OAuth and installation return) and `POST /v1/github/webhook`
(`X-Hub-Signature-256`, each `X-GitHub-Delivery` taken once, kept 7 days).

A webhook becomes, for each host that lists `trigger` and a matching GitHub rule (the contract's
`matchesTrigger`), a `trigger` delivery; `@topo-bots <bot> …` from the bot's owner or someone on its
Who can ask becomes a `start` (or `send` on the bot's thread for that issue or pull request), with 👀
once its machine takes it; and a linked author's pull request event becomes a `pr_event` for a
machine listing `prEvents`.

| GitHub event | Triggers |
| --- | --- |
| `issues` opened / closed / labeled / assigned | `issue_opened`, `issue_closed`, `labeled`, `assigned` (to the owner) |
| `issue_comment` created | `comment`, `mentioned` (the owner's login) |
| `pull_request` opened / synchronize / closed / ready_for_review / labeled / assigned / review_requested | `pr_opened`, `pr_pushed`, `pr_merged` or `pr_closed`, `pr_ready`, `labeled`, `assigned`, `review_requested` (the owner) |
| `pull_request_review` submitted | `review`, `mentioned` |
| `pull_request_review_comment` created | `review_comment`, `mentioned` |
| `check_run`, `check_suite`, `status` | `ci_failed` (once per commit); for a followed pull request, its checks and mergeability read back: `ci_passed`, `ci_finished` (`result=passed\|failed`), `pr_conflicted` |
| `workflow_run` completed | `workflow_finished` (`run=` one run) |
| `deployment_status` final | `deploy_finished` |
| `dependabot_alert`, `code_scanning_alert`, `secret_scanning_alert` created | `security_alert` |
| `installation`, `installation_repositories` | kept as the app's installations |

Events by the app itself, or posted through another GitHub App, start nothing.

### Slack

Each bot gets its own Slack app ([docs/slack-setup.md](docs/slack-setup.md)), created with the
owner's configuration-token grant and installed by the grant's Slack user. Connector routes:
`POST /v1/connector/slack/grants`, `DELETE …/grants/:teamId`, `POST /v1/connector/slack/connect`,
`POST …/connect/redeem`, `POST /v1/connector/slack/handoffs/redeem`,
`GET`/`DELETE /v1/connector/bots/:botId/slack`, `POST …/slack/apps`, `GET …/slack/members`,
`POST …/slack/handoffs`. Public: `POST /v1/slack/events/:appKey`,
`POST /v1/slack/interactivity/:appKey`, `GET /v1/slack/oauth/callback` (an app's install),
`GET /v1/slack/connect/callback` (Sign in with Slack). Signed events become `start`, `send` and
`trigger` deliveries for the host that has the bot; a thread reply that @mentions it is marked
`mentioned`.

### Linear

One Linear OAuth app per cloud, installed as `actor=app` ([docs/linear-setup.md](docs/linear-setup.md)).
Connector routes: `POST /v1/connector/linear/connect`, `…/connect/redeem`, `GET …/state`,
`DELETE …/workspaces/:id`, `GET …/workspaces/:id/members`, `PUT …/workspaces/:id/default-bot`,
`POST /v1/connector/bots/:botId/linear/comments` → 204. Browser: `GET /linear/oauth/callback`,
`GET /linear/install`. Public: `POST /v1/linear/webhook` (`Linear-Signature`, 5-minute
`webhookTimestamp`, deduped on `Linear-Delivery`). Agent sessions and @mentions ask the bot;
`assigned`, `mentioned`, `issue_created` and `issue_moved` start rules (`in=` a team, `project=`).
