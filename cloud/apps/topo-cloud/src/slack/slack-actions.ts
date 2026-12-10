// The shared verbs (connector.act) in Slack, as the bot's own app: find, check, read, post, react,
// edit, delete, capabilities and places, behind `topo slack …`.
import {
  CONNECTOR_USER_CONTAINER,
  CONNECTOR_WORKSPACE_CONTAINER,
  formatConnectorRef,
  isWorkspaceRef,
  parseConnectorRef,
  type ConnectorActionRequest,
  type ConnectorActionResponse,
  type ConnectorSourceCapabilities,
  type ConnectorWorkspaceView
} from '@topo-cloud/connector-contract'
import { randomBytes } from 'node:crypto'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { HttpError } from '../http/json-endpoint'
import { asSlackBot, readBotSlackApps, type SlackBotApp } from './slack-bot-app-records'
import { requireCallerBot } from './slack-bot-app-setup'
import { postAsBot } from './slack-bot-posts'
import { slackPlaceOf, slackRef } from './slack-threads'
import { SlackApiError, slackObject, slackString } from './slack-web-api'

type Answer = ConnectorActionResponse
type Result = Extract<Answer, { ok: true }>['result']

class Refusal extends Error {
  constructor(
    readonly refusal: string,
    message: string
  ) {
    super(message)
  }
}

const done = (result: Result): Answer => ({ ok: true, result })

const SLACK_LINK =
  /^https:\/\/[\w.-]*slack\.com\/archives\/([A-Z0-9]+)(?:\/p(\d{10})(\d{6}))?(?:\?(.*))?$/

/** Whether input that is no ref still names something in Slack (a link, #channel or @person). */
export function isSlackInput(raw: string): boolean {
  const text = raw.trim()
  return SLACK_LINK.test(text) || /^[#@]/.test(text) || text.startsWith('user:')
}

type Place = { app: SlackBotApp; channelId: string; threadTs?: string; messageTs?: string }

async function installedApps(caller: ConnectorCaller, botId: string): Promise<SlackBotApp[]> {
  return (await readBotSlackApps(caller.userId, botId)).filter((app) => app.state === 'installed')
}

/** The workspace input without a ref acts in: --workspace, the conversation's, or the bot's first. */
async function defaultApp(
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

async function appFor(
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

async function directMessageChannel(app: SlackBotApp, userId: string): Promise<string> {
  const opened = await asSlackBot(app, 'conversations.open', { users: userId })
  const channel = slackString(slackObject(opened.channel).id)
  if (!channel) {
    throw new Refusal('not_found', 'Slack could not open a DM with that person.')
  }
  return channel
}

type Person = { id: string; name: string }

async function findPeople(app: SlackBotApp, query: string): Promise<Person[]> {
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

async function listChannels(app: SlackBotApp): Promise<Channel[]> {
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

async function resolvePlace(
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

const placeRef = (place: Place, messageTs?: string) =>
  slackRef(place.app.teamId, place.channelId, place.threadTs, messageTs)

async function channelLabel(app: SlackBotApp, channelId: string): Promise<string> {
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

const REACTION_NAMES: Record<string, string> = {
  '👍': '+1',
  '👎': '-1',
  '🎉': 'tada',
  '👀': 'eyes',
  '✅': 'white_check_mark',
  '❤️': 'heart',
  '🚀': 'rocket',
  '🙏': 'pray',
  '😄': 'smile',
  '🔥': 'fire',
  '💯': '100',
  '❌': 'x',
  '⚠️': 'warning'
}

async function react(place: Place, args: ConnectorActionRequest['args']): Promise<Result> {
  const messageTs = place.messageTs ?? place.threadTs
  if (!messageTs || !args.emoji) {
    throw new Refusal('no_message', 'React needs a message ref and an emoji.')
  }
  const name = REACTION_NAMES[args.emoji] ?? args.emoji.replace(/^:|:$/g, '')
  try {
    await asSlackBot(place.app, args.remove ? 'reactions.remove' : 'reactions.add', {
      channel: place.channelId,
      timestamp: messageTs,
      name
    })
  } catch (error) {
    if (
      !(error instanceof SlackApiError && ['already_reacted', 'no_reaction'].includes(error.error))
    ) {
      throw error
    }
  }
  return { target: { ref: placeRef(place, messageTs), label: `:${name}:` } }
}

async function read(place: Place, args: ConnectorActionRequest['args']): Promise<Result> {
  const limit = args.limit ?? 20
  const before = args.before ? parseConnectorRef(args.before)?.messageId : undefined
  const answer = place.threadTs
    ? await asSlackBot(place.app, 'conversations.replies', {
        channel: place.channelId,
        ts: place.threadTs,
        limit: 200,
        ...(before ? { latest: before } : {})
      })
    : await asSlackBot(place.app, 'conversations.history', {
        channel: place.channelId,
        limit,
        ...(before ? { latest: before } : {})
      })
  let raw = (Array.isArray(answer.messages) ? answer.messages : []).map(slackObject)
  raw = place.threadTs
    ? raw.filter((message) => !before || Number(message.ts) < Number(before))
    : raw.toReversed()
  const older = raw.length > limit || answer.has_more === true
  raw = raw.slice(-limit)
  const names = new Map<string, string>()
  for (const userId of new Set(raw.flatMap((message) => slackString(message.user) ?? []))) {
    try {
      const user = slackObject((await asSlackBot(place.app, 'users.info', { user: userId })).user)
      names.set(
        userId,
        slackString(slackObject(user.profile).display_name) ?? slackString(user.real_name) ?? userId
      )
    } catch {
      names.set(userId, userId)
    }
  }
  const messages = raw.flatMap((message) => {
    const ts = slackString(message.ts)
    if (!ts) {
      return []
    }
    const userId = slackString(message.user)
    const author = (userId && names.get(userId)) || slackString(message.username) || 'a bot'
    const text = slackString(message.text) ?? ''
    const files = (Array.isArray(message.files) ? message.files : [])
      .map(slackObject)
      .flatMap((file) => {
        const id = slackString(file.id)
        return id
          ? [
              {
                id,
                name: slackString(file.name) ?? id,
                ...(slackString(file.mimetype) ? { type: slackString(file.mimetype) } : {})
              }
            ]
          : []
      })
    const threadTs = place.threadTs ?? slackString(message.thread_ts)
    return [
      {
        ref: slackRef(place.app.teamId, place.channelId, threadTs, ts),
        label: `${author}: ${text.slice(0, 80)}`.slice(0, 200),
        author: author.slice(0, 200),
        text,
        at: Math.round(Number(ts) * 1000),
        ...(files.length > 0 ? { files } : {})
      }
    ]
  })
  const oldest = messages[0]
  return {
    target: { ref: placeRef(place), label: await channelLabel(place.app, place.channelId) },
    messages,
    ...(older && oldest ? { before: oldest.ref } : {})
  }
}

async function post(place: Place, request: ConnectorActionRequest): Promise<Result> {
  const text = request.args.text
  if (!text) {
    throw new Refusal('no_text', 'Post needs text.')
  }
  if (request.args.postAt || request.args.card) {
    throw new Refusal('unsupported', 'This Topo Cloud posts at once, as text.')
  }
  const threadTs = place.threadTs ?? place.messageTs
  const woken =
    request.conversation?.source === 'slack' ? slackPlaceOf(request.conversation.externalId) : null
  if (woken && woken.channelId === place.channelId && (woken.threadTs ?? undefined) === threadTs) {
    throw new Refusal(
      'use_reply',
      'To answer the thread that woke you, use `topo bot reply`; a post there is refused.'
    )
  }
  const key = `post:${request.args.postId ?? randomBytes(16).toString('hex')}`
  const ts = await postAsBot(place.app, key, place.channelId, text, threadTs)
  return {
    target: {
      ref: slackRef(place.app.teamId, place.channelId, threadTs, ts),
      label: await channelLabel(place.app, place.channelId)
    }
  }
}

async function check(place: Place, args: ConnectorActionRequest['args']): Promise<Result> {
  const info = slackObject(
    (await asSlackBot(place.app, 'conversations.info', { channel: place.channelId })).channel
  )
  const label =
    info.is_im === true ? 'a direct message' : `#${slackString(info.name) ?? place.channelId}`
  let member = info.is_member === true || info.is_im === true
  let joined = false
  if (!member && args.join && info.is_private !== true) {
    await asSlackBot(place.app, 'conversations.join', { channel: place.channelId })
    member = true
    joined = true
  }
  const howToJoin = member
    ? undefined
    : info.is_private === true
      ? `Invite the bot in Slack: /invite @${place.app.botUserId ? `<@${place.app.botUserId}>` : 'the bot'}`
      : 'Run `topo slack check <place> --join` to join this public channel.'
  return {
    target: { ref: placeRef(place), label },
    access: {
      member,
      canRead: member,
      canPost: member,
      ...(howToJoin ? { howToJoin } : {}),
      ...(joined ? { joined: true as const } : {})
    }
  }
}

async function find(caller: ConnectorCaller, request: ConnectorActionRequest): Promise<Result> {
  if (request.args.search) {
    throw new Refusal(
      'unsupported',
      'Searching Slack needs a person’s own Slack sign-in, which this Topo Cloud does not keep.'
    )
  }
  const query = request.ref?.trim() ?? ''
  if (!query) {
    throw new Refusal('no_query', 'Find needs a name, link or @person.')
  }
  const parsed = parseConnectorRef(query)
  if (parsed?.source === 'slack' && isWorkspaceRef(parsed)) {
    // A whole workspace, as a rule's place: one the bot's app is installed in.
    const app = await appFor(caller, request.botId, parsed.workspaceId)
    return { matches: [{ ...workspaceView(app), exact: true }] }
  }
  if (parsed || SLACK_LINK.test(query)) {
    const place = await resolvePlace(caller, request)
    return {
      matches: [
        {
          ref: placeRef(place, place.messageTs),
          label: await channelLabel(place.app, place.channelId),
          exact: true
        }
      ]
    }
  }
  const app = await defaultApp(caller, request)
  if (query.startsWith('@')) {
    const wanted = query.slice(1).toLowerCase()
    const people = await findPeople(app, query)
    return {
      matches: people.slice(0, 20).map((person) => ({
        ref: formatConnectorRef({
          source: 'slack',
          workspaceId: app.teamId,
          containerId: CONNECTOR_USER_CONTAINER,
          threadId: person.id
        }),
        label: `${person.name} <@${person.id}>`,
        key: person.id,
        ...(person.name.toLowerCase() === wanted ? { exact: true as const } : {})
      }))
    }
  }
  const wanted = query.replace(/^#/, '').toLowerCase()
  const channels = (await listChannels(app))
    .filter((channel) => channel.name.toLowerCase().includes(wanted))
    .sort(
      (a, b) => Number(b.name.toLowerCase() === wanted) - Number(a.name.toLowerCase() === wanted)
    )
  return {
    matches: channels.slice(0, 20).map((channel) => ({
      ref: slackRef(app.teamId, channel.id),
      label: `#${channel.name}`,
      key: channel.id,
      ...(channel.name.toLowerCase() === wanted ? { exact: true as const } : {})
    }))
  }
}

async function editOrDelete(place: Place, request: ConnectorActionRequest): Promise<Result> {
  const ts = place.messageTs ?? place.threadTs
  if (!ts) {
    throw new Refusal('no_message', 'Name one of the bot’s own messages by its ref.')
  }
  try {
    await asSlackBot(
      place.app,
      request.verb === 'edit' ? 'chat.update' : 'chat.delete',
      request.verb === 'edit'
        ? { channel: place.channelId, ts, text: request.args.text ?? '' }
        : { channel: place.channelId, ts }
    )
  } catch (error) {
    if (
      error instanceof SlackApiError &&
      ['cant_update_message', 'cant_delete_message'].includes(error.error)
    ) {
      throw new Refusal('not_own_message', 'Only messages the bot posted itself can be changed.')
    }
    throw error
  }
  return {
    target: { ref: placeRef(place, ts), label: await channelLabel(place.app, place.channelId) }
  }
}

const workspaceView = (app: SlackBotApp) => ({
  ref: formatConnectorRef({
    source: 'slack',
    workspaceId: app.teamId,
    containerId: CONNECTOR_WORKSPACE_CONTAINER
  }),
  label: app.teamName ?? app.teamId
})

/** Each workspace the bot's app is installed in, with its channels as places. */
export async function slackPlaces(
  caller: ConnectorCaller,
  botId: string
): Promise<ConnectorWorkspaceView[]> {
  const views: ConnectorWorkspaceView[] = []
  for (const app of await installedApps(caller, botId)) {
    const channels = await listChannels(app).catch(() => [])
    views.push({
      source: 'slack',
      ...workspaceView(app),
      places: channels.map((channel) => ({
        ref: slackRef(app.teamId, channel.id),
        label: `#${channel.name}`,
        key: channel.id,
        exact: true as const
      }))
    })
  }
  return views
}

const YES = { status: 'yes', actor: 'bot' } as const

/** The bot's Slack capabilities, one entry per workspace its app is installed in. */
export async function slackCapabilities(
  caller: ConnectorCaller,
  botId: string
): Promise<ConnectorSourceCapabilities[]> {
  return (await installedApps(caller, botId)).map((app) => ({
    source: 'slack' as const,
    workspace: workspaceView(app),
    verbs: {
      reply: YES,
      react: YES,
      read: YES,
      post: YES,
      find: YES,
      check: YES,
      edit: YES,
      delete: YES,
      attach: {
        status: 'no',
        reason: 'This Topo Cloud does not upload files to Slack.',
        actor: 'bot'
      }
    }
  }))
}

/** The Slack part of POST /v1/connector/actions. */
export async function slackAction(
  caller: ConnectorCaller,
  request: ConnectorActionRequest
): Promise<Answer> {
  await requireCallerBot(caller, request.botId)
  try {
    switch (request.verb) {
      case 'capabilities':
        return done({ sources: await slackCapabilities(caller, request.botId) })
      case 'places':
        return done({ workspaces: await slackPlaces(caller, request.botId) })
      case 'find':
        return done(await find(caller, request))
      case 'check':
        return done(await check(await resolvePlace(caller, request), request.args))
      case 'read':
        return done(await read(await resolvePlace(caller, request), request.args))
      case 'post':
        return done(await post(await resolvePlace(caller, request), request))
      case 'react': {
        // No ref: the message that woke the run, its thread's root.
        const woken =
          !request.ref && request.conversation?.source === 'slack'
            ? slackPlaceOf(request.conversation.externalId)
            : null
        const place = woken
          ? {
              app: await appFor(caller, request.botId, woken.teamId),
              channelId: woken.channelId,
              threadTs: woken.threadTs ?? undefined
            }
          : await resolvePlace(caller, request)
        return done(await react(place, request.args))
      }
      case 'edit':
      case 'delete':
        return done(await editOrDelete(await resolvePlace(caller, request), request))
      default:
        return {
          ok: false,
          refusal: 'unsupported',
          message: `Slack does not take ${request.verb} here.`
        }
    }
  } catch (error) {
    if (error instanceof Refusal) {
      return { ok: false, refusal: error.refusal, message: error.message }
    }
    if (error instanceof SlackApiError) {
      return { ok: false, refusal: 'slack_refused', message: `Slack refused it: ${error.error}` }
    }
    if (error instanceof HttpError && error.code === 'not_installed') {
      return {
        ok: false,
        refusal: 'not_installed',
        message: 'This bot is not in Slack. Add it to Slack in Topo first.'
      }
    }
    throw error
  }
}
