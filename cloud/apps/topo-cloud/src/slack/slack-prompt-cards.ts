// A bot's approvals and questions in its Slack thread: a prompt event from its host posts a card with
// a button per option; a press (POST /v1/slack/interactivity/:appKey) answers it on the host.
import { createHash } from 'node:crypto'
import {
  CONNECTOR_LIMITS,
  type ConnectorEvent,
  type ConnectorPendingPrompt
} from '@topo-cloud/connector-contract'
import { enqueueDelivery } from '../connector/connector-delivery-queue'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { requestSlackAccess, SLACK_REQUEST_ACCESS_ACTION } from './slack-access-requests'
import { slackAskerRole } from './slack-askers'
import {
  appSigningSecret,
  asSlackBot,
  readSlackAppByKey,
  type SlackBotApp
} from './slack-bot-app-records'
import { readAccountBot } from './slack-bot-app-setup'
import { slackSealingKey } from './slack-config'
import type { AppKeyParams } from './slack-events'
import { readSignedSlackBody } from './slack-request-signature'
import { readSlackThread } from './slack-threads'
import { slackObject, slackString } from './slack-web-api'

const ANSWER_ACTION = 'topo_answer'
// Slack's caps: an actions block holds up to 25 elements, a button's text 75 characters.
const MAX_BUTTONS = 25
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

type PromptEvent = Extract<ConnectorEvent, { kind: 'prompt' }>

function promptText(prompt: ConnectorPendingPrompt): string {
  switch (prompt.kind) {
    case 'approval':
      return `*Approval needed:* ${prompt.tool}${prompt.summary ? `\n${prompt.summary}` : ''}`
    case 'question':
      return `${prompt.header ? `*${prompt.header}*\n` : ''}${prompt.question || 'A question for you'}`
    default:
      return `${prompt.text ?? 'The bot needs an answer.'}\nOpen Topo to answer it.`
  }
}

function cardBlocks(prompt: ConnectorPendingPrompt): unknown[] {
  const section = { type: 'section', text: { type: 'mrkdwn', text: cut(promptText(prompt), 3000) } }
  if (prompt.kind === 'unsupported' || prompt.options.length === 0) {
    return [section]
  }
  return [
    section,
    {
      type: 'actions',
      elements: prompt.options.slice(0, MAX_BUTTONS).map((option, index) => ({
        type: 'button',
        action_id: `${ANSWER_ACTION}_${index}`,
        text: { type: 'plain_text', text: cut(option.label || option.id, 75) },
        value: option.id
      }))
    }
  ]
}

async function closeCard(app: SlackBotApp, row: Record<string, unknown>, text: string) {
  await asSlackBot(app, 'chat.update', {
    channel: String(row.channel_id),
    ts: String(row.message_ts),
    text,
    blocks: [{ type: 'section', text: { type: 'mrkdwn', text: cut(text, 3000) } }]
  }).catch(() => undefined)
}

async function onPrompt(caller: ConnectorCaller, event: PromptEvent, now: number) {
  const externalId = event.conversation.externalId
  const thread = await readSlackThread(caller.userId, externalId)
  const app = thread ? await readSlackAppByKey(thread.appKey) : null
  if (!thread || app?.state !== 'installed') {
    return
  }
  const db = await getDatabase()
  const card = (
    await db.execute({
      sql: 'SELECT * FROM slack_prompt_cards WHERE user_id = ? AND external_id = ? AND prompt_id = ?',
      args: [caller.userId, externalId, event.prompt.promptId]
    })
  ).rows[0]
  if (event.answered) {
    if (card && card.state === 'open') {
      await db.execute({
        sql: `UPDATE slack_prompt_cards SET state = 'answered' WHERE app_key = ? AND channel_id = ? AND message_ts = ?`,
        args: [String(card.app_key), String(card.channel_id), String(card.message_ts)]
      })
      await closeCard(
        app,
        card,
        `Answered in Topo${event.answeredWith ? `: *${event.answeredWith}*` : '.'}`
      )
    }
    return
  }
  // A prompt Topo already showed (a resend, a snapshot) keeps its first card.
  if (card || event.prompt.raisedBy === 'topo') {
    return
  }
  const posted = await asSlackBot(app, 'chat.postMessage', {
    channel: thread.channelId,
    ...(thread.threadTs ? { thread_ts: thread.threadTs } : {}),
    text: cut(promptText(event.prompt), 3000),
    blocks: cardBlocks(event.prompt)
  })
  const ts = slackString(posted.ts)
  if (ts) {
    await db.execute({
      sql: `INSERT INTO slack_prompt_cards (app_key, channel_id, message_ts, user_id, machine_id, external_id,
              prompt_id, prompt_json, state, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?) ON CONFLICT DO NOTHING`,
      args: [
        app.appKey,
        thread.channelId,
        ts,
        caller.userId,
        caller.machineId,
        externalId,
        event.prompt.promptId,
        JSON.stringify(event.prompt),
        now
      ]
    })
  }
}

/** A host's events about its Slack conversations: prompts become cards, answered ones close. */
export async function handleSlackConnectorEvents(
  caller: ConnectorCaller,
  events: ConnectorEvent[],
  now = Date.now()
): Promise<void> {
  for (const event of events) {
    if (event.kind === 'prompt' && event.conversation.source === 'slack') {
      await onPrompt(caller, event, now)
    }
  }
}

async function ephemeral(
  app: SlackBotApp,
  payload: Record<string, unknown>,
  user: string,
  text: string
) {
  const channel =
    slackString(slackObject(payload.channel).id) ??
    slackString(slackObject(payload.container).channel_id)
  if (channel) {
    await asSlackBot(app, 'chat.postEphemeral', { channel, user, text }).catch(() => undefined)
  }
}

async function answerCard(
  app: SlackBotApp,
  payload: Record<string, unknown>,
  user: string,
  optionId: string,
  now: number
) {
  const container = slackObject(payload.container)
  const channel = slackString(container.channel_id) ?? slackString(slackObject(payload.channel).id)
  const messageTs =
    slackString(container.message_ts) ?? slackString(slackObject(payload.message).ts)
  const db = await getDatabase()
  const card =
    channel && messageTs
      ? (
          await db.execute({
            sql: 'SELECT * FROM slack_prompt_cards WHERE app_key = ? AND channel_id = ? AND message_ts = ?',
            args: [app.appKey, channel, messageTs]
          })
        ).rows[0]
      : undefined
  if (!card || card.state !== 'open') {
    await ephemeral(app, payload, user, 'This was already answered.')
    return
  }
  const bot = await readAccountBot(app.userId, app.botId)
  if (!bot || !(await slackAskerRole(app, bot, user))) {
    await ephemeral(
      app,
      payload,
      user,
      `Only the people ${bot?.name ?? 'this bot'}'s owner added can answer it.`
    )
    return
  }
  const prompt = JSON.parse(String(card.prompt_json)) as ConnectorPendingPrompt
  const option =
    prompt.kind === 'unsupported'
      ? undefined
      : prompt.options.find((entry) => entry.id === optionId)
  if (!option) {
    return
  }
  const taken = await db.execute({
    sql: `UPDATE slack_prompt_cards SET state = 'answered'
          WHERE app_key = ? AND channel_id = ? AND message_ts = ? AND state = 'open'`,
    args: [app.appKey, channel!, messageTs!]
  })
  if (taken.rowsAffected === 0) {
    return
  }
  await enqueueDelivery(
    {
      userId: app.userId,
      machineId: String(card.machine_id),
      deliveryId: `slka_${createHash('sha256').update(`${app.appKey}\0${channel}\0${messageTs}`).digest('base64url').slice(0, 40)}`,
      kind: 'answer',
      conversation: { source: 'slack', externalId: String(card.external_id) },
      expiresAt: now + CONNECTOR_LIMITS.deliveryTtlMs,
      requiresFeatures: ['answer'],
      requiresSource: 'slack',
      fields: { promptId: prompt.promptId, optionId: option.id }
    },
    now
  )
  await closeCard(app, card, `<@${user}> chose *${option.label || option.id}*`)
}

/** POST /v1/slack/interactivity/:appKey: a button pressed on one of the bot's messages. */
export async function receiveSlackInteraction(
  request: Request,
  context: AppKeyParams,
  now = Date.now()
): Promise<Response> {
  if (!slackSealingKey()) {
    return new Response('Not Found', { status: 404 })
  }
  const { appKey } = await context.params
  const app = await readSlackAppByKey(appKey)
  if (!app) {
    return new Response('Not Found', { status: 404 })
  }
  const signed = await readSignedSlackBody(request, appSigningSecret(app), now)
  if ('refused' in signed) {
    return signed.refused
  }
  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(new URLSearchParams(signed.body).get('payload') ?? '') as Record<
      string,
      unknown
    >
  } catch {
    return new Response('bad request', { status: 400 })
  }
  const user = slackString(slackObject(payload.user).id)
  const action = slackObject(Array.isArray(payload.actions) ? payload.actions[0] : undefined)
  const actionId = slackString(action.action_id) ?? ''
  if (
    payload.type !== 'block_actions' ||
    !user ||
    app.state !== 'installed' ||
    app.removedAt !== null
  ) {
    return new Response(null, { status: 200 })
  }
  if (actionId.startsWith(ANSWER_ACTION)) {
    await answerCard(app, payload, user, slackString(action.value) ?? '', now)
  } else if (actionId === SLACK_REQUEST_ACCESS_ACTION) {
    await ephemeral(app, payload, user, await requestSlackAccess(app, user, now))
  }
  return new Response(null, { status: 200 })
}
