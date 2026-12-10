// The slack_bot_apps rows: a bot's own Slack app per workspace, and its bot token.
import type { Row } from '@libsql/client'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'
import { sealSlackSecret, unsealSlackSecret } from './slack-sealing'
import { slackApi, SlackApiError, slackObject, slackString } from './slack-web-api'

// creating: apps.manifest.create was sent and its answer not kept. uncertain: the app exists but its
// events are not on yet. created: waits for its install. installed: has its bot token.
export type SlackAppState = 'creating' | 'uncertain' | 'created' | 'installed'

export type SlackBotApp = {
  appKey: string
  userId: string
  botId: string
  teamId: string
  state: SlackAppState
  grantUserId: string
  ownerSlackUserId: string
  appId: string | null
  clientId: string | null
  manifestRev: number | null
  oauthFailure: string | null
  botUserId: string | null
  installerUserId: string | null
  installerName: string | null
  teamName: string | null
  installExpiresAt: number | null
  createdAt: number
  removedAt: number | null
  row: Row
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const num = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value)

export function toSlackBotApp(row: Row): SlackBotApp {
  return {
    appKey: String(row.app_key),
    userId: String(row.user_id),
    botId: String(row.bot_id),
    teamId: String(row.team_id),
    state: String(row.state) as SlackAppState,
    grantUserId: String(row.grant_user_id),
    ownerSlackUserId: String(row.owner_slack_user_id),
    appId: text(row.app_id),
    clientId: text(row.client_id),
    manifestRev: num(row.manifest_rev),
    oauthFailure: text(row.oauth_failure),
    botUserId: text(row.bot_user_id),
    installerUserId: text(row.installer_user_id),
    installerName: text(row.installer_name),
    teamName: text(row.team_name),
    installExpiresAt: num(row.install_expires_at),
    createdAt: Number(row.created_at),
    removedAt: num(row.removed_at),
    row
  }
}

export const clientSecretContext = (appKey: string) => `client-secret\0${appKey}`
export const signingSecretContext = (appKey: string) => `signing-secret\0${appKey}`
const botTokenContext = (appKey: string) => `bot-token\0${appKey}`
const botRefreshContext = (appKey: string) => `bot-refresh\0${appKey}`

export async function readSlackAppByKey(appKey: string): Promise<SlackBotApp | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({ sql: 'SELECT * FROM slack_bot_apps WHERE app_key = ?', args: [appKey] })
  ).rows[0]
  return row ? toSlackBotApp(row) : null
}

/** The bot's apps that are still on (not removed), oldest first. */
export async function readBotSlackApps(userId: string, botId: string): Promise<SlackBotApp[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: `SELECT * FROM slack_bot_apps WHERE user_id = ? AND bot_id = ? AND removed_at IS NULL
            ORDER BY created_at, app_key`,
      args: [userId, botId]
    })
  ).rows
  return rows.map(toSlackBotApp)
}

export async function readBotSlackApp(
  userId: string,
  botId: string,
  teamId: string
): Promise<SlackBotApp | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM slack_bot_apps WHERE user_id = ? AND bot_id = ? AND team_id = ?',
      args: [userId, botId, teamId]
    })
  ).rows[0]
  return row ? toSlackBotApp(row) : null
}

/** The installed app a bot acts through in a workspace, or its first installed one; 404 not_installed. */
export async function requireInstalledApp(
  userId: string,
  botId: string,
  teamId?: string
): Promise<SlackBotApp> {
  const apps = (await readBotSlackApps(userId, botId)).filter((app) => app.state === 'installed')
  const app = teamId === undefined ? apps[0] : apps.find((entry) => entry.teamId === teamId)
  if (!app) {
    throw new HttpError(404, 'not_installed')
  }
  return app
}

/** Every bot user of this account's apps in a workspace: Topo's own, never listed as people. */
export async function topoBotUserIds(teamId: string): Promise<Set<string>> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: 'SELECT bot_user_id FROM slack_bot_apps WHERE team_id = ? AND bot_user_id IS NOT NULL',
      args: [teamId]
    })
  ).rows
  return new Set(rows.map((row) => String(row.bot_user_id)))
}

export function appSigningSecret(app: SlackBotApp): string | null {
  return unsealSlackSecret(text(app.row.signing_secret_sealed), signingSecretContext(app.appKey))
}

export function appClientSecret(app: SlackBotApp): string | null {
  return unsealSlackSecret(text(app.row.client_secret_sealed), clientSecretContext(app.appKey))
}

export async function storeBotToken(
  appKey: string,
  token: { accessToken: string; refreshToken?: string; expiresAt?: number },
  now = Date.now()
): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE slack_bot_apps SET bot_token_sealed = ?, bot_refresh_sealed = ?, bot_token_expires_at = ?,
            updated_at = ? WHERE app_key = ?`,
    args: [
      sealSlackSecret(token.accessToken, botTokenContext(appKey)),
      token.refreshToken ? sealSlackSecret(token.refreshToken, botRefreshContext(appKey)) : null,
      token.expiresAt ?? null,
      now,
      appKey
    ]
  })
}

// A rotating bot token is refreshed this long before it expires.
const BOT_REFRESH_AHEAD_MS = 5 * 60_000

/**
 * The app's bot token. An app made with token rotation on refreshes it with oauth.v2.access before
 * it expires; Topo's manifest leaves rotation off, so its tokens last until the app is uninstalled.
 */
export async function slackBotToken(app: SlackBotApp, now = Date.now()): Promise<string> {
  const token = unsealSlackSecret(text(app.row.bot_token_sealed), botTokenContext(app.appKey))
  if (!token) {
    throw new HttpError(404, 'not_installed')
  }
  const expiresAt = num(app.row.bot_token_expires_at)
  const refresh = unsealSlackSecret(text(app.row.bot_refresh_sealed), botRefreshContext(app.appKey))
  if (expiresAt === null || !refresh || expiresAt - BOT_REFRESH_AHEAD_MS > now) {
    return token
  }
  const clientSecret = appClientSecret(app)
  if (!app.clientId || !clientSecret) {
    return token
  }
  try {
    const answer = await slackApi('oauth.v2.access', {
      client_id: app.clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refresh
    })
    const accessToken = slackString(answer.access_token) ?? token
    await storeBotToken(app.appKey, {
      accessToken,
      refreshToken: slackString(answer.refresh_token) ?? refresh,
      expiresAt: typeof answer.expires_in === 'number' ? now + answer.expires_in * 1000 : undefined
    })
    return accessToken
  } catch (error) {
    if (error instanceof SlackApiError) {
      throw new HttpError(404, 'not_installed')
    }
    throw error
  }
}

/** A bot-token call; Slack refusing the token as gone reads as not_installed. */
export async function asSlackBot(
  app: SlackBotApp,
  method: string,
  params: Parameters<typeof slackApi>[1]
): Promise<Record<string, unknown>> {
  try {
    return await slackApi(method, params, await slackBotToken(app))
  } catch (error) {
    if (
      error instanceof SlackApiError &&
      ['invalid_auth', 'account_inactive', 'token_revoked', 'not_authed'].includes(error.error)
    ) {
      throw new HttpError(404, 'not_installed')
    }
    throw error
  }
}

export { slackObject }
