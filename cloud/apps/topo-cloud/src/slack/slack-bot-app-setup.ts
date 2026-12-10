// Creating or resuming a bot's own Slack app from its manifest with a workspace's config grant, and
// the install link that adds it: POST …/bots/:id/slack/apps, …/slack/handoffs and the redeem.
import { randomBytes } from 'node:crypto'
import {
  ConnectorBotSlackAppRequestSchema,
  ConnectorBotSlackHandOffRequestSchema,
  ConnectorSlackHandOffRedeemRequestSchema,
  type ConnectorBot
} from '@topo-cloud/connector-contract'
import { hashToken, newRecordId } from '../auth/opaque-tokens'
import { hostsWithBot, readHostBots } from '../connector/connector-hosts'
import { requireConnectorCaller, type ConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { publicOrigin } from '../http/public-origin'
import {
  SLACK_BOT_SCOPES,
  SLACK_MANIFEST_REV,
  slackAppManifest,
  slackAppUrls
} from './slack-app-manifest'
import {
  appClientSecret,
  clientSecretContext,
  readBotSlackApp,
  signingSecretContext,
  type SlackBotApp
} from './slack-bot-app-records'
import { requireSlackSealingKey, slackWebBase } from './slack-config'
import { slackGrant, withSlackGrant, type SlackGrant } from './slack-grants'
import { sealSlackSecret } from './slack-sealing'
import { slackApi, SlackApiError, slackObject, slackRefused, slackString } from './slack-web-api'

// An install link works this long, and only its newest one.
export const SLACK_INSTALL_LINK_TTL_MS = 30 * 60_000
const HANDOFF_TTL_MS = 5 * 60_000

export type BotParams = { params: Promise<{ botId: string }> }

/** The bot as the caller's own hello lists it; 404 unknown_bot otherwise. */
export async function requireCallerBot(
  caller: ConnectorCaller,
  botId: string
): Promise<ConnectorBot> {
  const machines = await hostsWithBot(caller.userId, botId)
  if (!machines.includes(caller.machineId)) {
    throw new HttpError(404, 'unknown_bot')
  }
  const bot = (await readHostBots(caller.userId, caller.machineId)).find(
    (entry) => entry.id === botId
  )
  if (!bot) {
    throw new HttpError(404, 'unknown_bot')
  }
  return bot
}

/** The bot as any of the account's hosts lists it (an event's bot), newest hello first. */
export async function readAccountBot(userId: string, botId: string): Promise<ConnectorBot | null> {
  for (const machineId of await hostsWithBot(userId, botId)) {
    const bot = (await readHostBots(userId, machineId)).find((entry) => entry.id === botId)
    if (bot) {
      return bot
    }
  }
  return null
}

type SetUp = { userId: string; botId: string; botName: string; teamId: string; origin: string }

// Errors after which Slack may still have made the app.
const AMBIGUOUS = new Set(['fatal_error', 'internal_error', 'request_timeout'])

async function updateRow(appKey: string, fields: Record<string, unknown>, now: number) {
  const names = Object.keys(fields)
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE slack_bot_apps SET ${names.map((name) => `${name} = ?`).join(', ')}, updated_at = ?
          WHERE app_key = ?`,
    args: [...names.map((name) => fields[name] as string | number | null), now, appKey]
  })
}

async function createApp(
  setUp: SetUp,
  grant: SlackGrant,
  existing: SlackBotApp | null,
  now: number
): Promise<string> {
  const db = await getDatabase()
  const appKey = existing?.appKey ?? newRecordId('sa').replace(/[^A-Za-z0-9_]/g, '')
  await db.execute({
    sql: `INSERT INTO slack_bot_apps (app_key, user_id, bot_id, team_id, state, grant_user_id,
            owner_slack_user_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, 'creating', ?, ?, ?, ?)
          ON CONFLICT(user_id, bot_id, team_id) DO UPDATE SET state = 'creating', app_id = NULL,
            client_id = NULL, client_secret_sealed = NULL, signing_secret_sealed = NULL,
            bot_token_sealed = NULL, bot_refresh_sealed = NULL, bot_user_id = NULL,
            installer_user_id = NULL, installer_name = NULL, grant_user_id = excluded.grant_user_id,
            owner_slack_user_id = excluded.owner_slack_user_id, removed_at = NULL,
            updated_at = excluded.updated_at`,
    args: [
      appKey,
      setUp.userId,
      setUp.botId,
      setUp.teamId,
      grant.userId,
      grant.slackUserId,
      now,
      now
    ]
  })
  let created: Record<string, unknown>
  try {
    created = await withSlackGrant(grant, (token) =>
      slackApi(
        'apps.manifest.create',
        { manifest: slackAppManifest(setUp.botName, setUp.origin, appKey, false) },
        token
      )
    )
  } catch (error) {
    // Slack said no for sure: nothing was made, so nothing is kept.
    if (error instanceof SlackApiError && !AMBIGUOUS.has(error.error)) {
      await db.execute({ sql: 'DELETE FROM slack_bot_apps WHERE app_key = ?', args: [appKey] })
      throw slackRefused(error)
    }
    await updateRow(appKey, { state: 'uncertain' }, now)
    throw error instanceof SlackApiError ? slackRefused(error) : error
  }
  const credentials = slackObject(created.credentials)
  const appId = slackString(created.app_id)
  const clientId = slackString(credentials.client_id)
  const clientSecret = slackString(credentials.client_secret)
  const signingSecret = slackString(credentials.signing_secret)
  if (!appId || !clientId || !clientSecret || !signingSecret) {
    await updateRow(appKey, { state: 'uncertain' }, now)
    throw new HttpError(503, 'slack_unavailable')
  }
  await updateRow(
    appKey,
    {
      state: 'uncertain',
      app_id: appId,
      client_id: clientId,
      client_secret_sealed: sealSlackSecret(clientSecret, clientSecretContext(appKey)),
      signing_secret_sealed: sealSlackSecret(signingSecret, signingSecretContext(appKey)),
      manifest_rev: SLACK_MANIFEST_REV
    },
    now
  )
  return appKey
}

/** Turns the app's events on (Slack checks the URL now), and brings its manifest up to date. */
async function updateManifest(
  setUp: SetUp,
  grant: SlackGrant,
  appKey: string,
  appId: string,
  now: number
) {
  try {
    await withSlackGrant(grant, (token) =>
      slackApi(
        'apps.manifest.update',
        { app_id: appId, manifest: slackAppManifest(setUp.botName, setUp.origin, appKey, true) },
        token
      )
    )
  } catch (error) {
    throw error instanceof SlackApiError ? slackRefused(error) : error
  }
  await updateRow(appKey, { manifest_rev: SLACK_MANIFEST_REV }, now)
}

async function installLink(
  app: { appKey: string; clientId: string; teamId: string; origin: string },
  now: number
) {
  const state = randomBytes(32).toString('base64url')
  const expiresAt = now + SLACK_INSTALL_LINK_TTL_MS
  await updateRow(
    app.appKey,
    { install_state_hash: hashToken(state), install_expires_at: expiresAt, oauth_failure: null },
    now
  )
  const url = new URL(`${slackWebBase()}/oauth/v2/authorize`)
  url.searchParams.set('client_id', app.clientId)
  url.searchParams.set('scope', SLACK_BOT_SCOPES.join(','))
  url.searchParams.set('redirect_uri', slackAppUrls(app.origin, app.appKey).redirect)
  url.searchParams.set('state', state)
  url.searchParams.set('team', app.teamId)
  return { authorizeUrl: url.toString(), expiresAt }
}

/**
 * Makes the bot's app in the workspace with `grantUserId`'s grant, or resumes the one it has (a newer
 * manifest, events turned on), and answers a fresh install link.
 */
export async function setUpSlackApp(setUp: SetUp, grantUserId: string, now = Date.now()) {
  const grant = await slackGrant(grantUserId, setUp.teamId, now)
  let existing = await readBotSlackApp(setUp.userId, setUp.botId, setUp.teamId)
  // An app Topo holds no secrets for (its creation's answer was lost) is made again.
  const resumable = existing?.appId && existing.clientId && appClientSecret(existing)
  let appKey = existing?.appKey
  let appId = existing?.appId ?? null
  let clientId = existing?.clientId ?? null
  if (!resumable || existing?.grantUserId !== grantUserId) {
    appKey = await createApp(setUp, grant, existing, now)
    existing = await readBotSlackApp(setUp.userId, setUp.botId, setUp.teamId)
    appId = existing?.appId ?? null
    clientId = existing?.clientId ?? null
  }
  if (!appKey || !appId || !clientId || !existing) {
    throw new HttpError(503, 'slack_unavailable')
  }
  try {
    await updateManifest(setUp, grant, appKey, appId, now)
  } catch (error) {
    // Slack no longer has the app (deleted in its settings): make a new one.
    if (
      error instanceof HttpError &&
      /app_not_found|invalid_app_id/.test(String(error.extra.message))
    ) {
      appKey = await createApp(setUp, grant, existing, now)
      const fresh = await readBotSlackApp(setUp.userId, setUp.botId, setUp.teamId)
      appId = fresh?.appId ?? null
      clientId = fresh?.clientId ?? null
      if (!appId || !clientId) {
        throw new HttpError(503, 'slack_unavailable')
      }
      await updateManifest(setUp, grant, appKey, appId, now)
      existing = fresh
    } else {
      throw error
    }
  }
  await updateRow(
    appKey,
    existing && existing.state !== 'installed'
      ? { state: 'created', removed_at: null }
      : { removed_at: null },
    now
  )
  const link = await installLink(
    { appKey, clientId, teamId: setUp.teamId, origin: setUp.origin },
    now
  )
  return { appId, ...link }
}

/** POST /v1/connector/bots/:botId/slack/apps → {appId, authorizeUrl, expiresAt}. */
export async function postSlackApp(request: Request, context: BotParams) {
  requireSlackSealingKey()
  const caller = await requireConnectorCaller(request)
  const { botId } = await context.params
  const body = await readJsonBody(request, ConnectorBotSlackAppRequestSchema)
  const bot = await requireCallerBot(caller, botId)
  return setUpSlackApp(
    {
      userId: caller.userId,
      botId,
      botName: bot.name,
      teamId: body.teamId,
      origin: publicOrigin(request)
    },
    caller.userId
  )
}

/** POST /v1/connector/bots/:botId/slack/handoffs → {code, expiresAt}; a new code replaces the last. */
export async function postSlackHandOff(request: Request, context: BotParams, now = Date.now()) {
  requireSlackSealingKey()
  const caller = await requireConnectorCaller(request)
  const { botId } = await context.params
  const body = await readJsonBody(request, ConnectorBotSlackHandOffRequestSchema)
  await requireCallerBot(caller, botId)
  const code = `tsh_${randomBytes(32).toString('base64url')}`
  const expiresAt = now + HANDOFF_TTL_MS
  const db = await getDatabase()
  await db.batch(
    [
      {
        sql: 'DELETE FROM slack_handoffs WHERE (user_id = ? AND bot_id = ? AND team_id = ?) OR expires_at <= ?',
        args: [caller.userId, botId, body.teamId, now]
      },
      {
        sql: `INSERT INTO slack_handoffs (code_hash, user_id, bot_id, team_id, created_at, expires_at)
              VALUES (?, ?, ?, ?, ?, ?)`,
        args: [hashToken(code), caller.userId, botId, body.teamId, now, expiresAt]
      }
    ],
    'write'
  )
  return { code, expiresAt }
}

/** POST /v1/connector/slack/handoffs/redeem: the code names bot, owner and workspace; the caller's grant pays. */
export async function redeemSlackHandOff(request: Request, now = Date.now()) {
  requireSlackSealingKey()
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(request, ConnectorSlackHandOffRedeemRequestSchema)
  const db = await getDatabase()
  const spent = (
    await db.execute({
      sql: `UPDATE slack_handoffs SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?
            RETURNING user_id, bot_id, team_id`,
      args: [now, hashToken(body.code), now]
    })
  ).rows[0]
  if (!spent) {
    throw new HttpError(409, 'handoff_expired')
  }
  const userId = String(spent.user_id)
  const botId = String(spent.bot_id)
  const teamId = String(spent.team_id)
  const bot = await readAccountBot(userId, botId)
  if (!bot) {
    throw new HttpError(404, 'unknown_bot')
  }
  const answer = await setUpSlackApp(
    { userId, botId, botName: bot.name, teamId, origin: publicOrigin(request) },
    caller.userId,
    now
  )
  return { teamId, ...answer }
}
