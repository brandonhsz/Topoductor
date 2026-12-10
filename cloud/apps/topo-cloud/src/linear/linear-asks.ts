// A person asking a bot in Linear: mentioning @Topo (an agent session), delegating an issue to it,
// writing in its session, or adding a bot:<handle> label. The cloud picks the bot, checks the person
// may ask it, and starts (or continues) the bot's conversation on its host.
import {
  BARE_MENTION_TEXT,
  CONNECTOR_LIMITS,
  type ConnectorAsker,
  type ConnectorBot
} from '@topo-cloud/connector-contract'
import { base64UrlSha256 } from '../auth/opaque-tokens'
import { enqueueDelivery } from '../connector/connector-delivery-queue'
import { readHostHello } from '../connector/connector-hosts'
import { recordLinearAccessRequest } from './linear-access-requests'
import { linearBotsInWorkspace, type LinearHostedBot } from './linear-bots'
import type { LinearConfig } from './linear-config'
import {
  issueConversationId,
  keepLinearConversation,
  sessionConversationId,
  type LinearConversation
} from './linear-conversations'
import { postLinearActivity, postLinearComment, type LinearActivityType } from './linear-posts'
import { workspaceLinearLinks, type LinearUserLink } from './linear-user-links'
import { readLinearWorkspace } from './linear-workspaces'

export const LINEAR_REQUEST_ORIGIN = 'linear_request'

export type LinearAskIssue = {
  id: string
  identifier: string
  title: string
  url: string
  description?: string | null
}

export type LinearAsker = { id: string; name?: string; email?: string; avatarUrl?: string | null }

/** Where an ask came from and where its notes go back: an agent session, or the issue's comments. */
export type LinearAskPlace =
  | { kind: 'session'; sessionId: string; url?: string | null }
  | { kind: 'issue' }

export type LinearAsk = {
  workspaceId: string
  asker: LinearAsker
  issue: LinearAskIssue
  place: LinearAskPlace
  /** The person's own words, or '' for a bare mention or a delegation. */
  text: string
  /** Linear's context for the agent (promptContext), when it sent one. */
  context?: string | null
  /** The bot a bot:<handle> label named. */
  handle?: string
  /** The Linear-Delivery id, which keys everything the ask makes. */
  key: string
}

// What the first words of a request may name a bot by: "@Topo reviewer please…", "reviewer: …".
function handleNamedIn(text: string, handles: Set<string>): string | null {
  for (const word of text.split(/\s+/).slice(0, 4)) {
    const bare = word.replace(/^[@*_`[(]+|[\]*_`),.:;!?]+$/g, '').toLowerCase()
    if (handles.has(bare)) {
      return bare
    }
  }
  return null
}

type Choice =
  | { kind: 'bot'; hosted: LinearHostedBot }
  | { kind: 'none' }
  | { kind: 'ambiguous'; handles: string[] }

function chooseBot(
  ask: LinearAsk,
  candidates: LinearHostedBot[],
  owners: Map<string, LinearUserLink>
): Choice {
  if (candidates.length === 0) {
    return { kind: 'none' }
  }
  const handles = new Set(candidates.flatMap(({ bot }) => (bot.handle ? [bot.handle] : [])))
  const isAskers = (hosted: LinearHostedBot) =>
    owners.get(hosted.userId)?.linearUserId === ask.asker.id
  const named = ask.handle?.toLowerCase() ?? handleNamedIn(ask.text, handles)
  if (named) {
    const withHandle = candidates.filter(({ bot }) => bot.handle === named)
    const pick =
      withHandle.find(isAskers) ??
      withHandle.find(({ workspace }) => workspace.members.includes(ask.asker.id)) ??
      withHandle[0]
    return pick ? { kind: 'bot', hosted: pick } : { kind: 'none' }
  }
  const byDefault = candidates.find(
    (hosted) => isAskers(hosted) && owners.get(hosted.userId)?.defaultBotId === hosted.bot.id
  )
  const own = candidates.filter(isAskers)
  const pick = byDefault ?? (own.length === 1 ? own[0] : undefined) ?? (candidates.length === 1 ? candidates[0] : undefined)
  return pick ? { kind: 'bot', hosted: pick } : { kind: 'ambiguous', handles: [...handles].sort() }
}

function roleOf(
  ask: LinearAsk,
  hosted: LinearHostedBot,
  owner: LinearUserLink | undefined
): ConnectorAsker['role'] | null {
  if (owner?.linearUserId === ask.asker.id) {
    return 'owner'
  }
  return hosted.workspace.members.includes(ask.asker.id) ? 'member' : null
}

/** A short note back where the person asked: an activity in their session, or a comment. */
export async function noteToAsker(
  config: LinearConfig,
  ask: Pick<LinearAsk, 'workspaceId' | 'issue' | 'place' | 'key'>,
  userId: string | null,
  body: string,
  type: LinearActivityType = 'response'
): Promise<void> {
  try {
    if (ask.place.kind === 'session') {
      await postLinearActivity(config, {
        userId,
        postKey: `note:${ask.key}:${type}`,
        workspaceId: ask.workspaceId,
        agentSessionId: ask.place.sessionId,
        type,
        body
      })
    } else {
      await postLinearComment(config, {
        userId,
        postKey: `note:${ask.key}`,
        workspaceId: ask.workspaceId,
        issueId: ask.issue.id,
        body
      })
    }
  } catch (error) {
    console.warn('[linear] could not post a note', error)
  }
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

function askerOf(
  ask: LinearAsk,
  role: ConnectorAsker['role'],
  words: string,
  context: string
): ConnectorAsker {
  const url = ask.place.kind === 'session' ? (ask.place.url ?? ask.issue.url) : ask.issue.url
  return {
    userId: ask.asker.id,
    ...(ask.asker.name ? { name: clip(ask.asker.name, CONNECTOR_LIMITS.maxDisplayTextLength) } : {}),
    role,
    place: { kind: 'issue', id: ask.issue.identifier },
    text: words,
    context: [{ kind: 'issue', text: context }],
    ...(URL.canParse(url) ? { url } : {}),
    ...(ask.asker.avatarUrl && URL.canParse(ask.asker.avatarUrl) ? { avatarUrl: ask.asker.avatarUrl } : {})
  }
}

function issueContext(ask: LinearAsk): string {
  if (ask.context) {
    return ask.context
  }
  const { identifier, title, description } = ask.issue
  return description ? `${identifier} ${title}\n\n${description}` : `${identifier} ${title}`
}

const deliveryIdFor = (key: string, hosted: LinearHostedBot) =>
  `lin_${base64UrlSha256(`${key}\n${hosted.userId}\n${hosted.bot.id}`).slice(0, 40)}`

const placeIdOf = (bot: ConnectorBot) => Buffer.from(JSON.stringify(['bot', bot.id])).toString('base64url')

/** The bot's start or send: false when nothing was queued (the bot isn't there, or may not be asked). */
async function deliverAsk(
  config: LinearConfig,
  ask: LinearAsk,
  hosted: LinearHostedBot,
  owner: LinearUserLink | undefined,
  kind: 'start' | 'send',
  now: number
): Promise<boolean> {
  const workspace = await readLinearWorkspace(ask.workspaceId)
  const { bot, userId } = hosted
  if (bot.paused) {
    await noteToAsker(config, ask, userId, `${bot.name} is paused right now. Try again later.`)
    return false
  }
  const role = roleOf(ask, hosted, owner)
  if (!role) {
    const recorded = await recordLinearAccessRequest(
      {
        ownerUserId: userId,
        botId: bot.id,
        workspaceId: ask.workspaceId,
        workspaceName: workspace?.name ?? '',
        requester: {
          id: ask.asker.id,
          name: ask.asker.name ?? '',
          handle: ask.asker.name ?? '',
          detail: ask.asker.email ?? ''
        }
      },
      now
    )
    const ownerName = owner?.name ?? 'its owner'
    await noteToAsker(
      config,
      ask,
      userId,
      recorded
        ? `${bot.name} only takes requests from people ${ownerName} added. I asked ${ownerName} to give you access.`
        : `${bot.name} only takes requests from people ${ownerName} added. Your request for access is waiting for ${ownerName}.`
    )
    return false
  }
  const externalId =
    ask.place.kind === 'session' ? sessionConversationId(ask.place.sessionId) : issueConversationId(ask.issue.id)
  const conversation: LinearConversation = {
    userId,
    externalId,
    machineId: hosted.machineId,
    botId: bot.id,
    workspaceId: ask.workspaceId,
    issueId: ask.issue.id,
    issueKey: ask.issue.identifier,
    agentSessionId: ask.place.kind === 'session' ? ask.place.sessionId : null
  }
  await keepLinearConversation(conversation, now)
  const words = ask.text.trim()
  const context = issueContext(ask)
  const asker = askerOf(ask, role, words || BARE_MENTION_TEXT, context)
  const shared = {
    asker,
    mentioned: true as const,
    ...(words ? {} : { bareMention: true as const }),
    askedAt: now
  }
  const fields =
    kind === 'start'
      ? {
          ...shared,
          agent: bot.agent,
          placeId: placeIdOf(bot),
          prompt: words ? `${words}\n\n${context}` : `${BARE_MENTION_TEXT}\n\n${context}`
        }
      : { ...shared, text: words || BARE_MENTION_TEXT }
  await enqueueDelivery(
    {
      userId,
      machineId: hosted.machineId,
      deliveryId: deliveryIdFor(ask.key, hosted),
      kind,
      conversation: { source: 'linear', externalId },
      expiresAt: now + CONNECTOR_LIMITS.requestWaitMs,
      fields,
      requiresFeatures: [],
      requiresSource: 'linear',
      origin: { kind: LINEAR_REQUEST_ORIGIN, id: `${userId}\n${externalId}` }
    },
    now
  )
  return true
}

/** A new ask: picks the bot it names (or the asker's default), then starts its conversation. */
export async function startLinearAsk(config: LinearConfig, ask: LinearAsk, now = Date.now()): Promise<void> {
  const candidates = await linearBotsInWorkspace(ask.workspaceId)
  const links = await workspaceLinearLinks(ask.workspaceId)
  const owners = new Map(links.map((link) => [link.userId, link]))
  const choice = chooseBot(ask, candidates, owners)
  if (choice.kind === 'none') {
    // A label naming no bot here is someone else's label: leave it alone.
    if (!ask.handle) {
      await noteToAsker(
        config,
        ask,
        null,
        'No Topo bot is turned on in this workspace yet. Its owner turns one on from Topo’s bot settings.'
      )
    }
    return
  }
  if (choice.kind === 'ambiguous') {
    await noteToAsker(
      config,
      ask,
      null,
      `Which bot? Mention one by name: ${choice.handles.map((handle) => `@Topo ${handle}`).join(', ')}.`
    )
    return
  }
  const { hosted } = choice
  const queued = await deliverAsk(config, ask, hosted, owners.get(hosted.userId), 'start', now)
  if (queued && ask.place.kind === 'session') {
    // Linear marks a session unresponsive without an activity within seconds.
    const host = await readHostHello(hosted.userId, hosted.machineId)
    await noteToAsker(
      config,
      ask,
      hosted.userId,
      host ? `${hosted.bot.name} on ${host.hostName} is picking this up.` : `${hosted.bot.name} is picking this up.`,
      'thought'
    )
  }
}

/** A follow-up in a bot's session: the next message of its conversation. */
export async function continueLinearAsk(
  config: LinearConfig,
  ask: LinearAsk,
  conversation: LinearConversation,
  now = Date.now()
): Promise<void> {
  const hosted = (await linearBotsInWorkspace(ask.workspaceId)).find(
    (entry) => entry.userId === conversation.userId && entry.bot.id === conversation.botId
  )
  if (!hosted) {
    await noteToAsker(config, ask, conversation.userId, 'This bot is no longer turned on here.', 'error')
    return
  }
  const links = await workspaceLinearLinks(ask.workspaceId)
  const owner = links.find((link) => link.userId === hosted.userId)
  await deliverAsk(config, ask, hosted, owner, 'send', now)
}

/** Stop pressed in a bot's session: cancels its running turn. */
export async function cancelLinearAsk(
  conversation: LinearConversation,
  key: string,
  now = Date.now()
): Promise<void> {
  await enqueueDelivery(
    {
      userId: conversation.userId,
      machineId: conversation.machineId,
      deliveryId: `lin_${base64UrlSha256(`${key}\ncancel`).slice(0, 40)}`,
      kind: 'cancel',
      conversation: { source: 'linear', externalId: conversation.externalId },
      expiresAt: now + CONNECTOR_LIMITS.deliveryTtlMs,
      fields: {},
      requiresFeatures: ['cancel'],
      requiresSource: 'linear'
    },
    now
  )
}
