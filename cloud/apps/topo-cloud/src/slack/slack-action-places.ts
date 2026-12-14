// Where a Slack action lands: the bot's installed app and the channel, thread or message a ref, link,
// #channel or @person names.
import {
  CONNECTOR_USER_CONTAINER,
  CONNECTOR_WORKSPACE_CONTAINER,
  formatConnectorRef,
  isWorkspaceRef,
  parseConnectorRef,
  type ConnectorActionRequest,
  type ConnectorActionResponse
} from '@topo-cloud/connector-contract'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { asSlackBot, readBotSlackApps, type SlackBotApp } from './slack-bot-app-records'
import { slackPlaceOf, slackRef } from './slack-threads'
import { slackObject, slackString } from './slack-web-api'

export type SlackActionResult = Extract<ConnectorActionResponse, { ok: true }>['result']

export class Refusal extends Error {
  constructor(
    readonly refusal: string,
    message: string
  ) {
    super(message)
  }
}

export const SLACK_LINK =
  /^https:\/\/[\w.-]*slack\.com\/archives\/([A-Z0-9]+)(?:\/p(\d{10})(\d{6}))?(?:\?(.*))?$/

export type Place = { app: SlackBotApp; channelId: string; threadTs?: string; messageTs?: string }

export async function installedApps(
  caller: ConnectorCaller,
  botId: string
): Promise<SlackBotApp[]> {
  return (await readBotSlackApps(caller.userId, botId)).filter((app) => app.state === 'installed')
}

/** The workspace input without a ref acts in: --workspace, the conversation's, or the bot's first. */
export async function defaultApp(
  caller: ConnectorCaller,
  request: ConnectorActionRequest
): Promise<SlackBotApp> {
  const apps = await installedApps(caller, request.botId)
  const workspace = request.args.workspace ? parseConnectorRef(request.args.workspace) : null
  const conversationTeam =
    request.conversation?.source === 'slack'
      ? slackPlaceOf(request.conversation.externalId)?.teamId
      : undefined
  const teamId = workspace?.source === 'slack' ? workspace.workspaceId : conversationTeam
  const app = teamId ? apps.find((entry) => entry.teamId === teamId) : apps[0]
  if (!app) {
    throw new Refusal(
      'not_installed',
      'This bot is not in that Slack workspace. Add it to Slack in Topo first.'
    )
  }
  return app
}

export async function appFor(
  caller: ConnectorCaller,
  botId: string,
  teamId: string
): Promise<SlackBotApp> {
  const app = (await installedApps(caller, botId)).find((entry) => entry.teamId === teamId)
  if (!app) {
    throw new Refusal('not_installed', 'This bot is not in that Slack workspace.')
  }
  return app
}

export async function directMessageChannel(app: SlackBotApp, userId: string): Promise<string> {
  const opened = await asSlackBot(app, 'conversations.open', { users: userId })
  const channel = slackString(slackObject(opened.channel).id)
  if (!channel) {
    throw new Refusal('not_found', 'Slack could not open a DM with that person.')
  }
  return channel
}

type Person = { id: string; name: string }

export async function findPeople(app: SlackBotApp, query: string): Promise<Person[]> {
  const wanted = query.replace(/^@/, '').trim().toLowerCase()
  const found: Person[] = []
  let cursor: string | undefined
  for (let page = 0; page < 10; page++) {
    const answer = await asSlackBot(app, 'users.list', { limit: 200, cursor })
    for (const raw of Array.isArray(answer.members) ? answer.members : []) {
      const user = slackObject(raw)
      const id = slackString(user.id)
      const profile = slackObject(user.profile)
      const names = [
        slackString(profile.display_name),
        slackString(user.real_name),
        slackString(user.name)
      ]
      if (
        id &&
        user.deleted !== true &&
        names.some((name) => name?.toLowerCase().includes(wanted))
      ) {
        found.push({ id, name: names.find(Boolean) ?? id })
      }
    }
    cursor = slackString(slackObject(answer.response_metadata).next_cursor)
    if (!cursor) {
      break
    }
  }
  return found
}

type Channel = { id: string; name: string }

export async function listChannels(app: SlackBotApp): Promise<Channel[]> {
  const channels: Channel[] = []
  let cursor: string | undefined
  for (let page = 0; page < 10; page++) {
    const answer = await asSlackBot(app, 'conversations.list', {
      types: 'public_channel,private_channel',
      exclude_archived: true,
      limit: 1000,
      cursor
    })
    for (const raw of Array.isArray(answer.channels) ? answer.channels : []) {
      const channel = slackObject(raw)
      const id = slackString(channel.id)
      const name = slackString(channel.name)
      if (id && name) {
        channels.push({ id, name })
      }
    }
    cursor = slackString(slackObject(answer.response_metadata).next_cursor)
    if (!cursor) {
      break
    }
  }
  return channels
}

export async function resolvePlace(
  caller: ConnectorCaller,
  request: ConnectorActionRequest
): Promise<Place> {
  const raw = request.ref?.trim()
  if (!raw) {
    throw new Refusal('no_place', 'Name a place: a ref, a Slack link or a #channel.')
  }
  const ref = parseConnectorRef(raw)
  if (ref) {
    if (ref.source !== 'slack' || isWorkspaceRef(ref)) {
      throw new Refusal('not_a_place', 'That ref names no Slack channel, thread or message.')
    }
    const app = await appFor(caller, request.botId, ref.workspaceId)
    if (ref.containerId === CONNECTOR_USER_CONTAINER && ref.threadId) {
      return { app, channelId: await directMessageChannel(app, ref.threadId) }
    }
    return { app, channelId: ref.containerId, threadTs: ref.threadId, messageTs: ref.messageId }
  }
  const link = SLACK_LINK.exec(raw)
  const app = await defaultApp(caller, request)
  if (link) {
    const messageTs = link[2] ? `${link[2]}.${link[3]}` : undefined
    const threadTs = new URLSearchParams(link[4] ?? '').get('thread_ts') ?? undefined
    return { app, channelId: link[1]!, threadTs: threadTs ?? messageTs, messageTs }
  }
  if (raw.startsWith('@') || raw.startsWith('user:')) {
    const userId = raw.startsWith('user:')
      ? raw.slice('user:'.length)
      : (await findPeople(app, raw)).find(
          (person) => person.name.toLowerCase() === raw.slice(1).toLowerCase()
        )?.id
    if (!userId) {
      throw new Refusal(
        'not_found',
        `No one in Slack is named ${raw}. Use \`topo slack find ${raw}\`.`
      )
    }
    return { app, channelId: await directMessageChannel(app, userId) }
  }
  const name = raw.replace(/^#/, '').toLowerCase()
  const channel = (await listChannels(app)).find((entry) => entry.name.toLowerCase() === name)
  if (!channel) {
    throw new Refusal('not_found', `No channel is named #${name}. Use \`topo slack find ${name}\`.`)
  }
  return { app, channelId: channel.id }
}

export const placeRef = (place: Place, messageTs?: string) =>
  slackRef(place.app.teamId, place.channelId, place.threadTs, messageTs)

export async function channelLabel(app: SlackBotApp, channelId: string): Promise<string> {
  try {
    const info = slackObject(
      (await asSlackBot(app, 'conversations.info', { channel: channelId })).channel
    )
    const name = slackString(info.name)
    return info.is_im === true ? 'a direct message' : name ? `#${name}` : channelId
  } catch {
    return channelId
  }
}

export const workspaceView = (app: SlackBotApp) => ({
  ref: formatConnectorRef({
    source: 'slack',
    workspaceId: app.teamId,
    containerId: CONNECTOR_WORKSPACE_CONTAINER
  }),
  label: app.teamName ?? app.teamId
})
