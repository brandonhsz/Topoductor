# Topo Cloud (self-hosted)

The sign-in service the Topo desktop talks to in place of `login.onorca.dev`: accounts with email
and password, the desktop's OAuth-style sign-in (authorization code + PKCE), server sign-in for
headless hosts, and connector tokens. Next.js (App Router, Node runtime) on Vercel, with Turso
(libSQL) as the database. Later phases add the connector, webhooks, GitHub, Slack and Linear to
this same app.

## Environment

| Variable | Where | Purpose |
| --- | --- | --- |
| `TURSO_DATABASE_URL` | production (required) | `libsql://<db>-<org>.turso.io`. Unset in development: `file:.data/topo-cloud.db`. |
| `TURSO_AUTH_TOKEN` | production | Token from `turso db tokens create`. |
| `TOPO_CLOUD_PUBLIC_URL` | production (recommended) | The public origin, e.g. `https://cloud.example.com`. It becomes the server sign-in links and the hosted code page's redirect URI. Without it the request's `Host` is used. |
| `TOPO_CLOUD_AUTO_MIGRATE` | optional | `1` applies pending migrations on the first request in production too; `0` turns that off in development. |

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
against these routes. It runs when the repository root has its dependencies installed
(`pnpm install` at the root) and skips otherwise, as in cloud-only CI.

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

`next build` skips its own type check because it can't run TypeScript 7; `pnpm typecheck`
(`tsc --noEmit`) is the check.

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

Browser pages: `GET /v1/desktop/auth/authorize` (only loopback `http://127.0.0.1|localhost|[::1]:*/auth/callback`
redirects, or this site's `/v1/desktop/auth/server-sign-in/code`), `/sign-in`, `/sign-up`,
`/authorize` (consent when already signed in), `/server-sign-in` (approve a host),
`/account` (sign out here or on every device).

Capability flags live in `src/auth/cloud-capability-flags.ts`. Tokens are random and opaque; the
database keeps only their SHA-256 hashes. Passwords use scrypt with a per-user salt. Sign-in
failures are limited to 10 per 15 minutes per email and IP.

Phase 2 builds on `requireDesktopCaller` / `resolveAccessToken` (`src/auth/access-token-auth.ts`)
and `resolveConnectorToken` (`src/connector/connector-tokens.ts`).
