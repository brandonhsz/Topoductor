// A Slack event as work for the bot's host: a mention, a DM or a reply in a thread it was asked in
// becomes a start or send; any event the host's bot automations listen for becomes a trigger.
import {
  BARE_MENTION_TEXT,
  CONNECTOR_LIMITS,
  type ConnectorAsker,
  type ConnectorBot,
  type ConnectorContextItem
} from '@topo-cloud/connector-contract'
import { enqueueDelivery } from '../connector/connector-delivery-queue'
import { hostsWithBot, readHostHello, type HostHello } from '../connector/connector-hosts'
import { offerSlackAccessRequest } from './slack-access-requests'
import { slackAskerRole, slackPerson } from './slack-askers'
import { asSlackBot, type SlackBotApp } from './slack-bot-app-records'
import { readAccountBot } from './slack-bot-app-setup'
import {
  deliveryIdOf,
  fireTriggers,
  messageTrigger,
  reactionTrigger,
  type SlackEvent
} from './slack-event-triggers'
import {
  isDirectMessage,
  readSlackThread,
  recordSlackThread,
  slackConversationId,
  slackRef
} from './slack-threads'
import { slackObject, slackString } from './slack-web-api'

// Messages people write; edits, joins and the bot's own posts are not asks.
const ASK_SUBTYPES = new Set([undefined, 'thread_broadcast', 'file_share'])
// Earlier thread messages a start reads for context.
const CONTEXT_MESSAGES = 20

const placeIdOf = (botId: string) =>
  Buffer.from(JSON.stringify(['bot', botId])).toString('base64url')

function placeKind(event: SlackEvent, channelId: string): ConnectorAsker['place']['kind'] {
  switch (event.channel_type) {
    case 'im':
      return 'direct_message'
    case 'mpim':
      return 'group_message'
    case 'channel':
      return 'public_channel'
    case 'group':
      return 'private_channel'
    default:
      return isDirectMessage(channelId) ? 'direct_message' : 'channel'
  }
}

/** The host to hand a bot's work to: the thread's own while it still has the bot, else the newest hello. */
export async function slackHostFor(
  userId: string,
  botId: string,
  preferred?: string
): Promise<HostHello | null> {
  const machines = await hostsWithBot(userId, botId)
  if (preferred && machines.includes(preferred)) {
    return readHostHello(userId, preferred)
  }
  const hosts = (
    await Promise.all(machines.map((machine) => readHostHello(userId, machine)))
  ).filter((host): host is HostHello => host !== null)
  return hosts.sort((a, b) => b.helloAt - a.helloAt)[0] ?? null
}

async function threadContext(
  app: SlackBotApp,
  channelId: string,
  rootTs: string,
  beforeTs: string
): Promise<ConnectorContextItem[]> {
  try {
    const answer = await asSlackBot(app, 'conversations.replies', {
      channel: channelId,
      ts: rootTs,
      limit: CONTEXT_MESSAGES + 1
    })
    const messages = (Array.isArray(answer.messages) ? answer.messages : []).map(slackObject)
    return messages
      .filter((message) => Number(message.ts) < Number(beforeTs))
      .slice(-CONTEXT_MESSAGES)
      .flatMap((message): ConnectorContextItem[] => {
        const text = slackString(message.text) ?? ''
        if (slackString(message.bot_id) || message.user === app.botUserId) {
          return [{ kind: 'bot', text }]
        }
        const userId = slackString(message.user)
        return userId ? [{ kind: 'earlier', userId, text }] : []
      })
  } catch {
    return [{ kind: 'unreadable' }]
  }
}

type Ask = { mentioned: boolean }

async function askBot(
  app: SlackBotApp,
  bot: ConnectorBot,
  event: SlackEvent,
  eventId: string,
  ask: Ask,
  now: number
): Promise<void> {
  const actorId = slackString(event.user)
  const channelId = slackString(event.channel)
  const ts = slackString(event.ts)
  if (!actorId || !channelId || !ts || !app.botUserId || bot.paused) {
    return
  }
  const dm = isDirectMessage(channelId)
  const rootTs = dm ? null : (slackString(event.thread_ts) ?? ts)
  const externalId = slackConversationId(app.teamId, channelId, rootTs, app.botUserId)
  const role = await slackAskerRole(app, bot, actorId)
  if (!role) {
    if (!slackString(event.bot_id)) {
      await offerSlackAccessRequest(app, bot, {
        userId: actorId,
        channelId,
        threadTs: rootTs ?? undefined
      })
    }
    return
  }
  const thread = await readSlackThread(app.userId, externalId)
  const host = await slackHostFor(app.userId, bot.id, thread?.machineId)
  if (!host) {
    return
  }
  const written = (slackString(event.text) ?? '').replaceAll(`<@${app.botUserId}>`, '').trim()
  const bareMention = written === '' && ask.mentioned
  const text = written || BARE_MENTION_TEXT
  if (!written && !bareMention) {
    return
  }
  const person = await slackPerson(app, actorId)
  const context =
    !thread && rootTs && rootTs !== ts ? await threadContext(app, channelId, rootTs, ts) : []
  const asker: ConnectorAsker = {
    userId: actorId,
    ...(person.name ? { name: person.name } : {}),
    role,
    place: { kind: placeKind(event, channelId), id: channelId },
    text,
    context,
    ...(person.avatarUrl ? { avatarUrl: person.avatarUrl } : {}),
    messageRef: slackRef(app.teamId, channelId, rootTs ?? undefined, ts),
    ...(slackString(event.bot_id) ? { app: true as const } : {})
  }
  const common = {
    userId: app.userId,
    machineId: host.machineId,
    deliveryId: deliveryIdOf(app.appKey, eventId, 'ask'),
    conversation: { source: 'slack' as const, externalId },
    expiresAt: now + CONNECTOR_LIMITS.requestWaitMs,
    requiresFeatures: [],
    requiresSource: 'slack'
  }
  const queued = thread
    ? await enqueueDelivery(
        {
          ...common,
          kind: 'send',
          fields: {
            text,
            asker,
            askedAt: now,
            ...(ask.mentioned ? { mentioned: true } : {}),
            ...(bareMention ? { bareMention: true } : {})
          }
        },
        now
      )
    : await enqueueDelivery(
        {
          ...common,
          kind: 'start',
          fields: {
            agent: bot.agent,
            placeId: placeIdOf(bot.id),
            prompt: text,
            asker,
            mentioned: ask.mentioned,
            askedAt: now,
            ...(bareMention ? { bareMention: true } : {})
          }
        },
        now
      )
  if (queued) {
    await recordSlackThread(
      {
        userId: app.userId,
        externalId,
        machineId: host.machineId,
        botId: bot.id,
        appKey: app.appKey,
        channelId,
        threadTs: rootTs
      },
      now
    )
    // 👀 says the bot took it; a failure to react changes nothing.
    await asSlackBot(app, 'reactions.add', {
      channel: channelId,
      timestamp: ts,
      name: 'eyes'
    }).catch(() => undefined)
  }
}

/** One event_callback from the bot's app, already verified and seen once. */
export async function routeSlackEvent(
  app: SlackBotApp,
  envelope: Record<string, unknown>,
  now = Date.now()
): Promise<void> {
  const event = slackObject(envelope.event)
  const eventId = slackString(envelope.event_id) ?? slackString(event.event_ts) ?? String(now)
  const bot = await readAccountBot(app.userId, app.botId)
  if (!bot || !app.botUserId) {
    return
  }
  // The bot's own posts are never asks or events.
  if (
    event.user === app.botUserId ||
    (slackString(event.bot_id) && slackString(event.app_id) === app.appId)
  ) {
    return
  }
  switch (event.type) {
    case 'app_mention': {
      await askBot(app, bot, event, eventId, { mentioned: true }, now)
      const happened = messageTrigger(app, event, 'mentioned')
      if (happened) {
        await fireTriggers(app, bot, `${eventId}:mentioned`, happened, now)
      }
      return
    }
    case 'message': {
      if (!ASK_SUBTYPES.has(slackString(event.subtype))) {
        return
      }
      const channelId = slackString(event.channel) ?? ''
      const mentioned = (slackString(event.text) ?? '').includes(`<@${app.botUserId}>`)
      if (isDirectMessage(channelId)) {
        await askBot(app, bot, event, eventId, { mentioned: true }, now)
      } else if (!mentioned && slackString(event.thread_ts)) {
        // A reply in a thread the bot was asked in goes to its chat; app_mention covers mentions.
        const externalId = slackConversationId(
          app.teamId,
          channelId,
          slackString(event.thread_ts) ?? null,
          app.botUserId
        )
        if (await readSlackThread(app.userId, externalId)) {
          await askBot(app, bot, event, eventId, { mentioned: false }, now)
        }
      }
      const happened = messageTrigger(app, event, 'message')
      if (happened) {
        await fireTriggers(app, bot, `${eventId}:message`, happened, now)
      }
      return
    }
    case 'reaction_added': {
      const happened = reactionTrigger(app, event)
      if (happened) {
        await fireTriggers(app, bot, eventId, happened, now)
      }
    }
  }
}
