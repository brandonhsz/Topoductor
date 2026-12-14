# The Topo GitHub app

Topo Cloud talks to GitHub as one GitHub App: it receives webhooks, posts as the app's bot, and
signs people in with the app's OAuth credentials. Register it once per Topo Cloud, under the
organization that will install it (Avena-Health), then set the six `GITHUB_APP_*` variables. While
any of them (or `TOPO_CLOUD_SECRET_KEY`) is missing, every GitHub route answers a bare `404` and
the desktop shows GitHub as off.

Below, `https://cloud.example.com` stands for `TOPO_CLOUD_PUBLIC_URL`.

## 1. Register the app

On GitHub: **Avena-Health → Settings → Developer settings → GitHub Apps → New GitHub App**
(registering it under the organization keeps it private to it).

| Setting | Value |
| --- | --- |
| GitHub App name | `Topo Bots` (its slug becomes `topo-bots`; the desktop tells people to write `@topo-bots <bot>`) |
| Homepage URL | `https://cloud.example.com` |
| Callback URL | `https://cloud.example.com/v1/github/callback` (only this one) |
| Expire user authorization tokens | **On** (Topo keeps the refresh token, sealed) |
| Request user authorization (OAuth) during installation | **On**: installing also signs the installer in, and GitHub then returns to the callback URL (the Setup URL field is disabled) |
| Enable Device Flow | Off |
| Setup URL | — (disabled by the setting above) |
| Redirect on update | Off |
| Webhook → Active | **On** |
| Webhook URL | `https://cloud.example.com/v1/github/webhook` |
| Webhook secret | A random string (`openssl rand -hex 32`), also set as `GITHUB_APP_WEBHOOK_SECRET` |
| SSL verification | Enabled |
| Where can this GitHub App be installed? | **Only on this account** |

If the name `topo-bots` is taken, the app gets another slug. Topo still answers `@topo-bots` (and
`@<slug>`, and `TOPO_GITHUB_MENTION` if set), but GitHub only suggests and links the app's real slug.

### Repository permissions

| Permission | Access | Why |
| --- | --- | --- |
| Metadata | Read-only | Mandatory; repositories and their ids. |
| Issues | Read and write | Read issues and comments; post comments and reactions as the bot. |
| Pull requests | Read and write | Read pull requests and mergeability; post reviews and review-comment reactions. |
| Contents | Read-only | Commit and branch data behind checks and pushes. |
| Checks | Read-only | Check runs and suites for `ci_*` triggers. |
| Commit statuses | Read-only | Statuses (Vercel and other CI) for `ci_*` triggers. |
| Actions | Read-only | Workflow runs for `workflow_finished`. |
| Deployments | Read-only | Deployment statuses for `deploy_finished`. |
| Dependabot alerts | Read-only | `security_alert`. |
| Code scanning alerts | Read-only | `security_alert`. |
| Secret scanning alerts | Read-only | `security_alert`. |

No organization or account permissions are needed.

### Subscribe to events

Issues, Issue comment, Pull request, Pull request review, Pull request review comment, Check run,
Check suite, Status, Workflow run, Deployment status, Dependabot alert, Code scanning alert, Secret
scanning alert. (Installation and installation-repositories events always reach an app; Topo keeps
its installations from them.)

## 2. Credentials → environment

On the app's page after creating it:

| Variable | From |
| --- | --- |
| `GITHUB_APP_ID` | "App ID" (a number). |
| `GITHUB_APP_SLUG` | The last part of the app's public link, `github.com/apps/<slug>`. |
| `GITHUB_APP_CLIENT_ID` | "Client ID" (`Iv23…`). Also the issuer of the app's JWTs. |
| `GITHUB_APP_CLIENT_SECRET` | "Generate a new client secret". |
| `GITHUB_APP_PRIVATE_KEY` | "Generate a private key" downloads a `.pem`. Paste it with its newlines written as `\n`, or as base64 (`base64 -i topo-bots.pem \| tr -d '\n'`). |
| `GITHUB_APP_WEBHOOK_SECRET` | The webhook secret from step 1. |

`TOPO_CLOUD_PUBLIC_URL` must be the origin the callback and webhook URLs above use, and
`TOPO_CLOUD_SECRET_KEY` must be set (it seals people's GitHub tokens). Redeploy after setting them;
`TOPO_CLOUD_GITHUB=0` turns GitHub off again without removing them.

Check it: the app's **Advanced → Recent Deliveries** should show the `ping` answered `200`
(`{"status":"pong"}`), and a desktop's hello answer then lists `triggers.github2`.

## 3. Install it on Avena-Health

Either from GitHub (**the app's page → Install App → Avena-Health**), or from Topo: after
**Connect GitHub** in a bot's connectors, Topo offers to install the app, which opens the same page
through Topo so the installation is linked to the person who installs it.

- Pick **All repositories**, or **Only select repositories** and the ones bots may work in.
- An organization owner installs it. Anyone else gets "Request" instead; GitHub asks the owners, and
  Topo shows the request as sent (`install: requested`) until an owner approves it.
- Approving it signs the installer in (step 1's "Request user authorization during installation"),
  which links their GitHub user to their Topo account.

Each teammate who wants a bot to answer them also connects GitHub once from Topo (**Connect GitHub**): that proves which GitHub user they are, so `@topo-bots <bot>` from them counts
as its owner, and their default bot answers a bare `@topo-bots`. Others are listed by their GitHub
username in a bot's **Who can ask**.

## Changing it later

- New permissions: edit the app, then an organization owner accepts them under **Avena-Health →
  Settings → GitHub Apps → Topo Bots** (GitHub keeps the old ones until then).
- A new private key or client secret: generate it, update the variable, redeploy, then delete the
  old one on GitHub.
- A new webhook secret: change it on GitHub and in `GITHUB_APP_WEBHOOK_SECRET` together; deliveries
  in between are refused with `401 invalid_signature` and can be redelivered from Recent Deliveries.
