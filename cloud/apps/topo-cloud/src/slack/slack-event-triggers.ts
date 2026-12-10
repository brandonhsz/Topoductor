// Slack events as the triggers a host's bot automations listen for: a message, a mention or a
// reaction, queued to each host whose rules match.
import { createHash } from 'node:crypto'
import {
  CONNECTOR_LIMITS,
  matchesTrigger,
  type ConnectorBot,
  type ConnectorEventTrigger,
  type ConnectorSourceEvent
} from '@topo-cloud/connector-contract'
import { enqueueDelivery } from '../connector/connector-delivery-queue'
import { hostsWithBot, readHostHello } from '../connector/connector-hosts'
import { slackOwnerIds, slackPerson } from './slack-askers'
import type { SlackBotApp } from './slack-bot-app-records'
import { isDirectMessage, readSlackThread, slackConversationId, slackRef } from './slack-threads'
import { slackObject, slackString } from './slack-web-api'

export type SlackEvent = Record<string, unknown>

export const deliveryIdOf = (...parts: string[]) =>
  `slk_${createHash('sha256').update(parts.join('\0')).digest('base64url').slice(0, 40)}`

const stamp = (ts: string) => Math.round(Number(ts) * 1000)

type SlackTriggerEvent = {
  source: ConnectorSourceEvent
  key: string
  occurredAt: number
  channelId: string
  rootTs: string | null
  text?: string
}

export async function fireTriggers(
  app: SlackBotApp,
  bot: ConnectorBot,
  eventId: string,
  happened: SlackTriggerEvent,
  now: number
): Promise<void> {
  if (!app.botUserId) {
    return
  }
  const owners = await slackOwnerIds(app)
  const ownerUserId = app.ownerSlackUserId
  const actorId = happened.source.actorId
  const externalId = slackConversationId(
    app.teamId,
    happened.channelId,
    isDirectMessage(happened.channelId) ? null : happened.rootTs,
    app.botUserId
  )
  const thread = await readSlackThread(app.userId, externalId)
  let actorName: string | undefined
  for (const machineId of await hostsWithBot(app.userId, bot.id)) {
    const host = await readHostHello(app.userId, machineId)
    const rules = (host?.triggers ?? []).filter(
      (rule): rule is ConnectorEventTrigger => rule.source === 'slack' && rule.botId === bot.id
    )
    for (const rule of rules) {
      if (!matchesTrigger(rule, happened.source, { botUserId: app.botUserId, ownerUserId })) {
        continue
      }
      actorName ??= (await slackPerson(app, actorId)).name
      const wait = Math.min(
        Math.max(rule.graceMinutes * 60_000, 60_000),
        CONNECTOR_LIMITS.maxTriggerWaitMs
      )
      await enqueueDelivery(
        {
          userId: app.userId,
          machineId,
          deliveryId: deliveryIdOf(app.appKey, eventId, rule.id, machineId),
          kind: 'trigger',
          conversation: { source: 'slack', externalId },
          expiresAt: now + wait,
          requiresFeatures: ['trigger'],
          requiresSource: 'slack',
          fields: {
            automationId: rule.automationId,
            triggerId: rule.id,
            botId: bot.id,
            ...(rule.inThread ? { inThread: true } : {}),
            ...(rule.inThread && thread
              ? { owner: { conversation: { source: 'slack', externalId }, actsFor: null } }
              : {}),
            event: {
              key: happened.key.slice(0, 256),
              actorId,
              ...(owners.has(actorId) ? { fromOwner: true } : {}),
              ...(happened.source.itemAuthorId && owners.has(happened.source.itemAuthorId)
                ? { onOwnerMessage: true }
                : {}),
              ...(happened.source.subjectRef ? { subject: happened.source.subjectRef } : {}),
              occurredAt: happened.occurredAt,
              ...(actorName ? { actor: actorName } : {}),
              place: happened.channelId,
              ...(happened.text
                ? { text: happened.text.slice(0, CONNECTOR_LIMITS.maxTriggerTextLength) }
                : {})
            }
          }
        },
        now
      )
    }
  }
}

export function messageTrigger(
  app: SlackBotApp,
  event: SlackEvent,
  kind: 'message' | 'mentioned'
): SlackTriggerEvent | null {
  const actorId = slackString(event.user)
  const channelId = slackString(event.channel)
  const ts = slackString(event.ts)
  if (!actorId || !channelId || !ts) {
    return null
  }
  const rootTs = slackString(event.thread_ts) ?? ts
  const text = slackString(event.text) ?? ''
  return {
    source: {
      source: 'slack',
      event: kind,
      actorId,
      in: channelId,
      inRef: slackRef(app.teamId, channelId),
      subject: rootTs,
      subjectRef: slackRef(app.teamId, channelId, rootTs),
      text
    },
    key: `${app.teamId}:${channelId}:${ts}`,
    occurredAt: stamp(ts),
    channelId,
    rootTs,
    text
  }
}

export function reactionTrigger(app: SlackBotApp, event: SlackEvent): SlackTriggerEvent | null {
  const actorId = slackString(event.user)
  const reaction = slackString(event.reaction)
  const item = slackObject(event.item)
  const channelId = slackString(item.channel)
  const ts = slackString(item.ts)
  if (!actorId || !reaction || item.type !== 'message' || !channelId || !ts) {
    return null
  }
  const itemAuthorId = slackString(event.item_user)
  return {
    source: {
      source: 'slack',
      event: 'reaction',
      actorId,
      in: channelId,
      inRef: slackRef(app.teamId, channelId),
      subject: ts,
      subjectRef: slackRef(app.teamId, channelId, ts),
      text: `:${reaction}:`,
      ...(itemAuthorId ? { itemAuthorId } : {})
    },
    key: `${app.teamId}:${channelId}:${ts}:${reaction}:${actorId}`,
    occurredAt: stamp(slackString(event.event_ts) ?? ts),
    channelId,
    rootTs: ts,
    text: `:${reaction}:`
  }
}
