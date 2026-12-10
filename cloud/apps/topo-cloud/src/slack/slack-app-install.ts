// GET /v1/slack/oauth/callback: Slack's redirect after someone approves a bot's install link. Only
// the Slack user whose grant made the app may install it; anyone else's approval is kept as
// oauthFailure 'other_user' and installs nothing.
import { hashToken } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { publicOrigin } from '../http/public-origin'
import { slackAppUrls } from './slack-app-manifest'
import { appClientSecret, storeBotToken, toSlackBotApp } from './slack-bot-app-records'
import { slackSealingKey } from './slack-config'
import { slackResultPage } from './slack-result-page'
import { slackApi, SlackApiError, slackObject, slackString } from './slack-web-api'

async function personName(token: string, userId: string): Promise<string | null> {
  try {
    const user = slackObject((await slackApi('users.info', { user: userId }, token)).user)
    const profile = slackObject(user.profile)
    return (
      slackString(profile.display_name) ??
      slackString(user.real_name) ??
      slackString(user.name) ??
      null
    )
  } catch {
    return null
  }
}

export async function slackInstallCallback(request: Request, now = Date.now()): Promise<Response> {
  if (!slackSealingKey()) {
    return slackResultPage('Slack is off', 'This Topo Cloud has Slack switched off.', 404)
  }
  const url = new URL(request.url)
  const state = url.searchParams.get('state') ?? ''
  const db = await getDatabase()
  const row = state
    ? (
        await db.execute({
          sql: 'SELECT * FROM slack_bot_apps WHERE install_state_hash = ?',
          args: [hashToken(state)]
        })
      ).rows[0]
    : undefined
  const app = row ? toSlackBotApp(row) : null
  if (!app || (app.installExpiresAt ?? 0) <= now) {
    return slackResultPage(
      'This link expired',
      'Get a new link from Topo and approve it in Slack.',
      400
    )
  }
  const code = url.searchParams.get('code')
  const clientSecret = appClientSecret(app)
  if (!code || !app.clientId || !clientSecret) {
    return slackResultPage(
      'Not installed',
      'Slack did not approve the app. Try again from Topo.',
      400
    )
  }
  let answer: Record<string, unknown>
  try {
    answer = await slackApi('oauth.v2.access', {
      client_id: app.clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: slackAppUrls(publicOrigin(request), app.appKey).redirect
    })
  } catch (error) {
    const reason = error instanceof SlackApiError ? error.error : 'slack_unavailable'
    return slackResultPage(
      'Not installed',
      `Slack refused the install (${reason}). Try again from Topo.`,
      502
    )
  }
  const installer = slackString(slackObject(answer.authed_user).id)
  const team = slackObject(answer.team)
  const accessToken = slackString(answer.access_token)
  const botUserId = slackString(answer.bot_user_id)
  if (installer !== app.ownerSlackUserId || slackString(team.id) !== app.teamId) {
    await db.execute({
      sql: `UPDATE slack_bot_apps SET oauth_failure = 'other_user', install_state_hash = NULL, updated_at = ?
            WHERE app_key = ?`,
      args: [now, app.appKey]
    })
    return slackResultPage(
      'Approved by another Slack account',
      'Sign in to Slack with the account that connected this workspace to Topo, then get a new link in Topo.',
      403
    )
  }
  if (!accessToken || !botUserId) {
    return slackResultPage(
      'Not installed',
      'Slack did not send the app’s token. Try again from Topo.',
      502
    )
  }
  await storeBotToken(
    app.appKey,
    {
      accessToken,
      refreshToken: slackString(answer.refresh_token),
      expiresAt: typeof answer.expires_in === 'number' ? now + answer.expires_in * 1000 : undefined
    },
    now
  )
  await db.execute({
    sql: `UPDATE slack_bot_apps SET state = 'installed', bot_user_id = ?, installer_user_id = ?,
            installer_name = ?, team_name = ?, oauth_failure = NULL, install_state_hash = NULL,
            install_expires_at = NULL, removed_at = NULL, updated_at = ?
          WHERE app_key = ?`,
    args: [
      botUserId,
      installer,
      await personName(accessToken, installer),
      slackString(team.name) ?? null,
      now,
      app.appKey
    ]
  })
  return slackResultPage(
    'Your bot is in Slack',
    'Mention it in a channel or send it a direct message. You can close this tab.'
  )
}
