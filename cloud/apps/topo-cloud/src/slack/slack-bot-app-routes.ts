// A bot's Slack as its host reads and changes it: GET and DELETE …/bots/:id/slack and GET …/members.
import type { ConnectorBotSlackState } from '@topo-cloud/connector-contract'
import { requireConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { noContent } from '../http/json-endpoint'
import { SLACK_MANIFEST_REV } from './slack-app-manifest'
import {
  asSlackBot,
  readBotSlackApps,
  requireInstalledApp,
  topoBotUserIds,
  type SlackBotApp
} from './slack-bot-app-records'
import { requireCallerBot, type BotParams } from './slack-bot-app-setup'
import { requireSlackSealingKey } from './slack-config'
import { hasSlackGrant } from './slack-grants'
import { slackObject, slackString } from './slack-web-api'

const teamOf = (request: Request): string | undefined =>
  new URL(request.url).searchParams.get('team') || undefined

async function appState(app: SlackBotApp): Promise<ConnectorBotSlackState> {
  const failure = app.oauthFailure === 'other_user' ? { oauthFailure: 'other_user' as const } : {}
  switch (app.state) {
    case 'installed':
      return {
        state: 'installed',
        teamId: app.teamId,
        appId: app.appId ?? '',
        botUserId: app.botUserId ?? '',
        installerUserId: app.installerUserId ?? '',
        ...(app.teamName ? { teamName: app.teamName } : {}),
        ...(app.installerName ? { installerName: app.installerName } : {}),
        ...((app.manifestRev ?? 0) < SLACK_MANIFEST_REV ? { updateNeeded: true as const } : {}),
        ...failure
      }
    case 'created':
      return { state: 'created', teamId: app.teamId, appId: app.appId ?? '', ...failure }
    default:
      return (await hasSlackGrant(app.grantUserId, app.teamId))
        ? { state: 'uncertain', teamId: app.teamId, ...failure }
        : { state: 'grant_expired', teamId: app.teamId, ...failure }
  }
}

/** GET /v1/connector/bots/:botId/slack[?team=]: that workspace's state (or the first's) and every one's. */
export async function readBotSlack(request: Request, context: BotParams) {
  requireSlackSealingKey()
  const caller = await requireConnectorCaller(request)
  const { botId } = await context.params
  await requireCallerBot(caller, botId)
  const teams = await Promise.all((await readBotSlackApps(caller.userId, botId)).map(appState))
  const teamId = teamOf(request)
  const shown =
    teamId === undefined
      ? teams[0]
      : teams.find((state) => 'teamId' in state && state.teamId === teamId)
  return { ...(shown ?? { state: 'not_created' as const }), teams }
}

/** DELETE …/slack[?team=]: no new work from Slack there (or anywhere); the app itself stays in Slack. */
export async function removeBotSlack(request: Request, context: BotParams, now = Date.now()) {
  requireSlackSealingKey()
  const caller = await requireConnectorCaller(request)
  const { botId } = await context.params
  await requireCallerBot(caller, botId)
  const teamId = teamOf(request)
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE slack_bot_apps SET removed_at = ?, updated_at = ?
          WHERE user_id = ? AND bot_id = ? AND removed_at IS NULL ${teamId ? 'AND team_id = ?' : ''}`,
    args: teamId ? [now, now, caller.userId, botId, teamId] : [now, now, caller.userId, botId]
  })
  return noContent()
}

// users.list pages read for one lookup; a larger workspace answers complete: false.
const MEMBER_PAGES = 10
const MAX_MATCHES = 50

/** GET …/slack/members?q=[&team=]: full members and other apps whose names match, for Who can ask. */
export async function slackMembers(request: Request, context: BotParams) {
  requireSlackSealingKey()
  const caller = await requireConnectorCaller(request)
  const { botId } = await context.params
  await requireCallerBot(caller, botId)
  const app = await requireInstalledApp(caller.userId, botId, teamOf(request))
  const query = (new URL(request.url).searchParams.get('q') ?? '').trim().toLowerCase()
  const ours = await topoBotUserIds(app.teamId)
  const members: { id: string; name: string; avatarUrl?: string; app?: true }[] = []
  let cursor: string | undefined
  let complete = true
  for (let page = 0; ; page++) {
    if (page === MEMBER_PAGES) {
      complete = false
      break
    }
    const answer = await asSlackBot(app, 'users.list', { limit: 200, cursor })
    for (const raw of Array.isArray(answer.members) ? answer.members : []) {
      const user = slackObject(raw)
      const id = slackString(user.id)
      const profile = slackObject(user.profile)
      const shown =
        slackString(profile.display_name) ?? slackString(user.real_name) ?? slackString(user.name)
      if (
        !id ||
        !shown ||
        user.deleted === true ||
        id === 'USLACKBOT' ||
        ours.has(id) ||
        user.is_restricted === true ||
        user.is_ultra_restricted === true
      ) {
        continue
      }
      const names = [shown, slackString(user.real_name), slackString(user.name)]
      if (query && !names.some((name) => name?.toLowerCase().includes(query))) {
        continue
      }
      const isApp = user.is_bot === true
      const avatarUrl = slackString(profile.image_192) ?? slackString(profile.image_72)
      members.push({
        id,
        name: isApp ? `${shown} (app)` : shown,
        ...(avatarUrl ? { avatarUrl } : {}),
        ...(isApp ? { app: true as const } : {})
      })
    }
    cursor = slackString(slackObject(answer.response_metadata).next_cursor)
    if (!cursor) {
      break
    }
  }
  return {
    members: members.slice(0, MAX_MATCHES),
    complete: complete && members.length <= MAX_MATCHES
  }
}
