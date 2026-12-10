# Linear setup

Topo Cloud talks to Linear as one OAuth app that is installed with `actor=app`. Topo appears in a
workspace as its own app user, which you can @mention or assign. People link their own Linear
account from Topo's bot settings, and a bot answers in Linear under its own name.

Until the three `LINEAR_*` variables and `TOPO_CLOUD_SECRET_KEY` are all set, Linear is off:
every Linear route answers a bare `404`, the hello answer lists no Linear feature, and the desktop
shows Linear as unavailable.

## 1. Create the OAuth app

1. In Linear, open **Settings → API → OAuth applications → New OAuth application**. Create it in
   the workspace that should own the app.
2. Fill in the app:
   - **Name**: `Topo`. People see this name when they @mention the app and on what it writes;
     each bot's replies carry the bot's own name.
   - **Callback URLs**: `https://<TOPO_CLOUD_PUBLIC_URL>/linear/oauth/callback`. Use exactly
     your public origin, with no trailing slash.
   - **Public**: turn this on if workspaces other than yours will install Topo.
3. Turn on **Webhooks** and set:
   - **URL**: `https://<TOPO_CLOUD_PUBLIC_URL>/v1/linear/webhook`
   - **Data change events**: **Issues** and **Comments**
   - **App events**: **Agent session events**. This shows Linear's agent-session UI for Topo.
     When someone @mentions or delegates to Topo, it answers with a "picking this up" note
     within Linear's 10-second limit.
   - Keep **Permission changes** on, so that Linear also sends `OAuthApp revoked` when a
     workspace removes Topo.
4. Save the app. Copy the **Client ID**, the **Client secret** and the **Webhook signing
   secret**.

You do not set the scopes in the Linear UI; Topo asks for them in the authorize URL:

- **Workspace install**: `actor=app` with `read,write,app:mentionable,app:assignable`. The cloud
  keeps the app's token and refresh token encrypted, and refreshes them before they expire.
- **Linking a person**: `actor=user` with PKCE and no client secret. The scope is `read`, or
  `read,write` when the desktop asks to keep the person's own login. In that case the login is
  sealed to that computer's key, and the cloud keeps none of it. Otherwise the cloud revokes the
  token right after reading who the person is.

## 2. Set the environment

| Variable | Value |
| --- | --- |
| `LINEAR_CLIENT_ID` | The app's client ID |
| `LINEAR_CLIENT_SECRET` | The app's client secret |
| `LINEAR_WEBHOOK_SECRET` | The webhook signing secret |
| `TOPO_CLOUD_SECRET_KEY` | 32 bytes, base64 or hex (`openssl rand -base64 32`). The same key that seals webhook secrets. Linear tokens are sealed with it too, so changing it uninstalls every workspace. |
| `TOPO_CLOUD_PUBLIC_URL` | Your public origin. It must match the callback URL above. |
| `TOPO_CLOUD_LINEAR` | Optional. `0` turns Linear off while keeping the variables. |

Redeploy after you set them. Migration `0005_linear_connector` adds the Linear tables and runs on
its own: at the first request in development, or with `TOPO_CLOUD_AUTO_MIGRATE=1`.

## 3. Install Topo in a workspace

- **Workspace admins**: in Topo, open a bot's Linear settings and click **Connect**. Linear asks
  you to sign in, then asks you to install Topo in the workspace. Both happen in one trip.
- **Anyone else**: Connect only links your account. If Topo isn't installed yet, Topo tells you
  so and shows an install link, `https://<TOPO_CLOUD_PUBLIC_URL>/linear/install`, to pass to an
  admin.

To remove Topo, use Linear's **Settings → Applications**. Linear's revoke webhook marks the
workspace as uninstalled.

## How people use it

- **Ask a bot**: @mention or delegate to **Topo** on an issue, starting with the bot's handle,
  e.g. `@Topo reviewer why does checkout fail?`. If you name no bot, the request goes to your
  default bot for the workspace, or to your only bot. Follow-ups in the same agent session
  continue the conversation, and **Stop** cancels the bot's turn.
- **Use a label**: adding the label `bot:<handle>` to an issue starts that bot on the issue. It
  answers as an issue comment.
- **Who can ask**: the bot's owner, and the Linear people the owner added as members. Anyone else
  gets a note, and the owner sees an access request in Topo.
- **Automations**: rules with `source: linear` react to:
  - `issue_created`
  - `issue_moved` (a status change)
  - `assigned` (an issue assigned to the bot's owner)
  - `mentioned` (the owner @mentioned in a comment)

  The owner's own changes and changes made by integrations start nothing.
