# Slack on a self-hosted Topo Cloud

Each Topo (bot) gets its own Slack app, made from a manifest by the cloud with the owner's
workspace grant, installed by that owner, and woken through the Events API. The cloud never runs
an agent: it turns Slack events into deliveries for the host that has the bot, and posts the
host's replies and verbs as the bot.

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `TOPO_CLOUD_SECRET_KEY` | yes | The same 32-byte key webhooks use. Seals grants, app client and signing secrets and bot tokens (AES-256-GCM). |
| `TOPO_CLOUD_PUBLIC_URL` | yes | The origin Slack calls back, e.g. `https://cloud.example.com`. Every app's Events, Interactivity and OAuth URLs are made from it. |
| `TOPO_CLOUD_SLACK` | no | `0` switches Slack off. |
| `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` | no | The Sign in with Slack app (below). Without them, Sign in with Slack is off; bots still work. |

Slack is on when the secret key is valid, the public URL is set and `TOPO_CLOUD_SLACK` isn't `0`.
Off, hello answers leave out `slack.teams` and `sends.mentioned` (and the shared `actions`, `refs`,
`places` and `triggers.*` features, unless GitHub or Linear is on: see the README's Hello features),
and the Slack routes answer
`503 slack_unavailable` (Sign in with Slack: a bare `404`, which the desktop reads as off).

## What the owner registers

Nothing per bot. Two things once:

1. **A workspace grant, from each person who sets up bots.** In Slack, open
   <https://api.slack.com/apps>, find **Your App Configuration Tokens**, **Generate Token** for the
   workspace, and paste the **Refresh Token** (`xoxe-…`) into Topo's Topo setup. The cloud spends it
   at once (`tooling.tokens.rotate`) and keeps only the rotation, sealed, rotating it again before
   its 12 hours run out. Whoever pasted it owns the apps it makes: only they may approve an
   install. Removing the grant in Topo deletes it here.
2. **Optional: a Sign in with Slack app**, so people link their Slack identity to their Topo account
   (owners' other Slack accounts count as the owner). Create one Slack app by hand:
   - OAuth & Permissions → Redirect URLs: `${TOPO_CLOUD_PUBLIC_URL}/v1/slack/connect/callback`
   - OpenID Connect scopes: `openid`, `profile`, `email`
   - Distribute it publicly if people from other workspaces sign in.
   - Put its Client ID and Client Secret in `SLACK_CLIENT_ID` / `SLACK_CLIENT_SECRET`.

## What happens per bot

`POST /v1/connector/bots/:botId/slack/apps` with the grant's workspace:

1. `apps.manifest.create` with the bot's name, bot scopes (`app_mentions:read`, `channels:history`,
   `channels:join`, `channels:read`, `chat:write`, `files:read`, `groups:history`, `groups:read`,
   `im:history`, `im:read`, `im:write`, `reactions:read`, `reactions:write`, `team:read`,
   `users:read`), the OAuth redirect `${PUBLIC_URL}/v1/slack/oauth/callback` and
   Interactivity at `${PUBLIC_URL}/v1/slack/interactivity/<appKey>`.
2. `apps.manifest.update` turns on Event Subscriptions at `${PUBLIC_URL}/v1/slack/events/<appKey>`
   (`app_mention`, `message.channels`, `message.groups`, `message.im`, `reaction_added`). Slack
   checks the URL with a `url_verification` signed by the new app's secret, which the cloud
   already holds. If that fails, the app reads as `uncertain` and setting up again retries it.
3. The answer's `authorizeUrl` (valid 30 minutes) installs the app; the cloud swaps the code with
   `oauth.v2.access` and keeps the bot token sealed (a rotating one, should Slack hand one out, is
   refreshed before it expires).
   Someone other than the grant's user approving it installs nothing (`oauthFailure: other_user`).

A hand-off (`…/slack/handoffs`, redeemed at `/v1/connector/slack/handoffs/redeem`) lets another
Topo account with a grant for that workspace make the app for the bot's owner.

The bot's picture (`PUT /v1/connector/bots/:botId/avatar`, an uploaded PNG) becomes the app's icon
through `apps.icon.set`. A mascot is only remembered: the cloud has no mascot images.

## Events

Requests are checked against the app's signing secret (`v0` HMAC-SHA256 over `v0:ts:body`, 5
minutes' tolerance) and the app's workspace; Slack's retries of an event id run once. Events of an
app removed in Topo are ignored.

| Slack event | Topo |
| --- | --- |
| `app_mention` | `start` (a new thread, or one the bot hasn't answered) or `send` (its thread), `mentioned: true`; plus `mentioned` trigger rules |
| `message.im` | `start`/`send` in the DM's chat |
| `message.*` reply in a thread the bot was asked in | `send` to that chat |
| any other `message` | `message` trigger rules (`in`, `textContains`, `from`, `exceptFrom`, `inThread`) |
| `reaction_added` | `reaction` trigger rules, with `onOwnerMessage` |

Asking needs the person to be the bot's owner or one of its members; anyone else gets an
ephemeral **Request access**, which DMs the owner a link that opens the request in Topo. Each ask
is routed to the host whose hello lists the bot (the one that answered the thread first, while it
still does), gets 👀, and carries the thread's earlier messages as context.

A permission prompt the host reports (`POST /v1/connector/events`, `kind: prompt`) is posted as a
card in the thread; the owner's or a member's button press is sent to the host as an `answer`.
