// "@topo-bots <handle> …" in an issue, pull request, comment or review: the named bot (or the asker's
// default) gets a start on its thread there, or a send once it has one, when the asker is its owner or
// on its Who can ask. Anyone else, and an ask naming no bot, gets the app's answer in public.
import { createHash } from 'node:crypto'
import {
  BARE_MENTION_TEXT,
  CONNECTOR_LIMITS,
  type ConnectorBot
} from '@topo-cloud/connector-contract'
import { enqueueDelivery } from '../connector/connector-delivery-queue'
import { readHostHello } from '../connector/connector-hosts'
import { getDatabase } from '../database/topo-cloud-database'
import type { GitHubAppConfig } from './github-app-config'
import { messageSlot, postIssueComment, signedBody } from './github-comments'
import type { GitHubAsk } from './github-webhook-signals'
import { linksOfGitHubUser, readGitHubLinks } from './github-links'
import { ensureGitHubThread, markGitHubThreadStarted } from './github-threads'
import { botOnInstallation, subjectRef } from './github-trigger-routing'

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The words after the app's mention, and the handle they start with; null when it isn't mentioned. */
export function parseBotMention(
  body: string,
  mentions: readonly string[]
): { handle: string | null; rest: string; afterHandle: string } | null {
  const pattern = new RegExp(
    `(^|[^\\w-])@(?:${mentions.map(escapeRegExp).join('|')})(?:\\[bot\\])?(?![\\w-])`,
    'i'
  )
  const match = pattern.exec(body)
  if (!match) {
    return null
  }
  const rest = body.slice(match.index + match[0].length)
  const handle = /^[ \t]+([a-z0-9]+(?:-[a-z0-9]+)*)(?![\w-])/i.exec(rest)
  return {
    handle: handle ? handle[1]!.toLowerCase() : null,
    rest: rest.trim(),
    afterHandle: handle ? rest.slice(handle[0].length).trim() : rest.trim()
  }
}

type PlacedBot = { userId: string; machineId: string; bot: ConnectorBot; helloAt: number }

/** Every account's bots that are on GitHub in this installation, each on its newest host. */
export async function botsOnInstallation(installationId: string): Promise<PlacedBot[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: `SELECT b.user_id, b.machine_id, b.bot_json, h.hello_at FROM connector_host_bots b
            JOIN connector_hosts h ON h.user_id = b.user_id AND h.machine_id = b.machine_id
            WHERE b.bot_json LIKE ?`,
      args: [`%"workspaceId":"${installationId}"%`]
    })
  ).rows
  const newest = new Map<string, PlacedBot>()
  for (const row of rows) {
    const bot = JSON.parse(String(row.bot_json)) as ConnectorBot
    const placed = {
      userId: String(row.user_id),
      machineId: String(row.machine_id),
      bot,
      helloAt: Number(row.hello_at)
    }
    const hasRow = (bot.sharedAppWorkspaces ?? []).some(
      (entry) => entry.source === 'github' && entry.workspaceId === installationId
    )
    const key = `${placed.userId}\0${bot.id}`
    if (hasRow && (newest.get(key)?.helloAt ?? -1) < placed.helloAt) {
      newest.set(key, placed)
    }
  }
  return [...newest.values()]
}

type Role = 'owner' | 'member'

async function roleOf(placed: PlacedBot, ask: GitHubAsk): Promise<Role | null> {
  const links = await readGitHubLinks(placed.userId)
  if (links.some((link) => link.githubUserId === ask.author.id)) {
    return 'owner'
  }
  const row = (placed.bot.sharedAppWorkspaces ?? []).find(
    (entry) => entry.source === 'github' && entry.workspaceId === ask.repo.installationId
  )
  return row?.members.includes(ask.author.id) ? 'member' : null
}

const placeIdOf = (botId: string) =>
  Buffer.from(JSON.stringify(['bot', botId])).toString('base64url')

const requestIdOf = (ask: GitHubAsk, placed: PlacedBot) =>
  `gha-${createHash('sha256').update(`${ask.key}\0${placed.userId}\0${placed.bot.id}`).digest('base64url')}`

function askerNote(ask: GitHubAsk, mention: string): string {
  const where = `${ask.repo.fullName}#${ask.subject.number}`
  const lines = [
    ask.subject.kind === 'pull_request'
      ? `Asked on GitHub in pull request ${where}${ask.subject.headRef ? ` (branch ${ask.subject.headRef})` : ''}.`
      : `Asked on GitHub in issue ${where}.`,
    'Your final message is posted there as a comment by the Topo GitHub app, and `topo bot reply` posts there too; use gh for anything else on GitHub.',
    `Never write @${mention} in anything you post on GitHub: it asks a bot again.`
  ]
  return lines.join('\n').slice(0, CONNECTOR_LIMITS.maxAskerNoteLength)
}

async function answerInPublic(config: GitHubAppConfig, ask: GitHubAsk, text: string) {
  await postIssueComment(config, ask.repo, ask.subject.number, signedBody(text, null)).catch(
    (error: unknown) => console.warn('[github] could not answer an ask', error)
  )
}

/** Hands each ask to its bot's machine, or answers it on GitHub; how many were queued. */
export async function routeGitHubAsks(
  config: GitHubAppConfig,
  asks: readonly GitHubAsk[],
  now = Date.now()
): Promise<number> {
  let queued = 0
  for (const ask of asks) {
    const mention = parseBotMention(ask.body, config.mentions)
    if (!mention) {
      continue
    }
    const bots = (await botsOnInstallation(ask.repo.installationId)).filter((placed) =>
      botOnInstallation({ ...placed.bot, paused: false }, ask.repo.installationId)
    )
    if (bots.length === 0) {
      continue
    }
    const named = mention.handle
      ? bots.filter((placed) => placed.bot.handle?.toLowerCase() === mention.handle)
      : []
    let chosen = named
    let words = named.length > 0 ? mention.afterHandle : mention.rest
    if (chosen.length === 0) {
      const defaults = new Set(
        (await linksOfGitHubUser(ask.author.id)).flatMap((link) =>
          link.defaultBotId ? [`${link.userId}\0${link.defaultBotId}`] : []
        )
      )
      chosen = bots.filter((placed) => defaults.has(`${placed.userId}\0${placed.bot.id}`))
      words = mention.rest
    }
    if (chosen.length === 0) {
      const handles = bots.flatMap((placed) => (placed.bot.handle ? [placed.bot.handle] : []))
      await answerInPublic(
        config,
        ask,
        `@${ask.author.login}, which bot? Name one after the mention, as \`@${config.mentions[0]} <bot> …\`${
          handles.length > 0
            ? `: ${[...new Set(handles)]
                .sort()
                .map((handle) => `\`${handle}\``)
                .join(', ')}`
            : ''
        }.`
      )
      continue
    }
    let picked: { placed: PlacedBot; role: Role } | null = null
    for (const placed of chosen) {
      const role = await roleOf(placed, ask)
      if (role && (!picked || (picked.role === 'member' && role === 'owner'))) {
        picked = { placed, role }
      }
    }
    if (!picked) {
      const name = chosen[0]!.bot.name
      await answerInPublic(
        config,
        ask,
        `@${ask.author.login}, ${name} only takes requests from its owner and the people they add. Ask its owner to add you to ${name}'s Who can ask in Topo.`
      )
      continue
    }
    const { placed, role } = picked
    if (placed.bot.paused) {
      await answerInPublic(
        config,
        ask,
        `@${ask.author.login}, ${placed.bot.name} is paused right now.`
      )
      continue
    }
    queued += (await queueAsk(config, ask, placed, role, words, now)) ? 1 : 0
  }
  return queued
}

async function queueAsk(
  config: GitHubAppConfig,
  ask: GitHubAsk,
  placed: PlacedBot,
  role: Role,
  words: string,
  now: number
): Promise<boolean> {
  const host = await readHostHello(placed.userId, placed.machineId)
  if (!host?.sources.includes('github')) {
    return false
  }
  const thread = await ensureGitHubThread(
    {
      userId: placed.userId,
      machineId: placed.machineId,
      botId: placed.bot.id,
      repo: ask.repo,
      number: ask.subject.number,
      kind: ask.subject.kind
    },
    now
  )
  const bare = words.length === 0
  const note = askerNote(ask, config.mentions[0]!)
  const takesNote = host.features.includes('askerNote')
  const text = bare ? BARE_MENTION_TEXT : words
  const issueText = [ask.subject.title, ask.subject.body].filter(Boolean).join('\n\n')
  const asker = {
    userId: ask.author.id,
    name: ask.author.login,
    role,
    place: { kind: ask.subject.kind, id: `${ask.repo.fullName}#${ask.subject.number}` },
    text: takesNote ? text : `${text}\n\n${note}`,
    context: !thread.started && issueText ? [{ kind: 'issue' as const, text: issueText }] : [],
    ...(ask.url ? { url: ask.url } : {}),
    ...(ask.author.avatarUrl ? { avatarUrl: ask.author.avatarUrl } : {}),
    messageRef: `${subjectRef(ask.repo, ask.subject.number)}:${messageSlot(ask.commentKind, ask.commentId)}`,
    ...(takesNote ? { note } : {})
  }
  const requestId = requestIdOf(ask, placed)
  const conversation = { source: 'github' as const, externalId: thread.externalId }
  const common = {
    asker,
    ...(bare ? { bareMention: true } : {}),
    askedAt: ask.occurredAt
  }
  const startFields = {
    agent: placed.bot.agent,
    placeId: placeIdOf(placed.bot.id),
    prompt: asker.text,
    ...common,
    mentioned: true
  }
  const fields = thread.started ? { text: asker.text, ...common, mentioned: true } : startFields
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO github_requests (request_id, external_id, comment_id, comment_kind, bot_name, restart_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    args: [
      requestId,
      thread.externalId,
      ask.commentId,
      ask.commentKind,
      placed.bot.name,
      thread.started ? JSON.stringify({ ...startFields, asker: { ...asker, context: [] } }) : null,
      now
    ]
  })
  const added = await enqueueDelivery(
    {
      userId: placed.userId,
      machineId: placed.machineId,
      deliveryId: requestId,
      kind: thread.started ? 'send' : 'start',
      conversation,
      expiresAt: now + CONNECTOR_LIMITS.requestWaitMs,
      fields,
      requiresFeatures: [],
      requiresSource: 'github',
      origin: { kind: 'github_request', id: requestId }
    },
    now
  )
  if (added && !thread.started) {
    await markGitHubThreadStarted(thread.externalId)
  }
  return added
}
