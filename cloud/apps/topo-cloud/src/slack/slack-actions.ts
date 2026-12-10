// The shared verbs (connector.act) in Slack, as the bot's own app: find, check, read, post, react,
// edit, delete, capabilities and places, behind `topo slack …`.
import {
  CONNECTOR_USER_CONTAINER,
  formatConnectorRef,
  isWorkspaceRef,
  parseConnectorRef,
  type ConnectorActionRequest,
  type ConnectorActionResponse,
  type ConnectorSourceCapabilities,
  type ConnectorWorkspaceView
} from '@topo-cloud/connector-contract'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { HttpError } from '../http/json-endpoint'
import {
  appFor,
  channelLabel,
  defaultApp,
  findPeople,
  installedApps,
  listChannels,
  placeRef,
  Refusal,
  resolvePlace,
  SLACK_LINK,
  workspaceView,
  type SlackActionResult as Result
} from './slack-action-places'
import { requireCallerBot } from './slack-bot-app-setup'
import { check, editOrDelete, post, react, read } from './slack-message-verbs'
import { slackPlaceOf, slackRef } from './slack-threads'
import { SlackApiError } from './slack-web-api'

type Answer = ConnectorActionResponse

const done = (result: Result): Answer => ({ ok: true, result })

/** Whether input that is no ref still names something in Slack (a link, #channel or @person). */
export function isSlackInput(raw: string): boolean {
  const text = raw.trim()
  return SLACK_LINK.test(text) || /^[#@]/.test(text) || text.startsWith('user:')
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
