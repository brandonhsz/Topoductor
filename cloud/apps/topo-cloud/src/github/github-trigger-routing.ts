// GitHub's trigger events to the machines whose hello rules take them: each rule's bot must be on
// GitHub in the event's installation, its owner's own doings start nothing but what GitHub itself
// reports (and a pull request they open, for a rule that says from=me), and the contract's matcher
// decides the rest.
import { createHash } from 'node:crypto'
import {
  CONNECTOR_LIMITS,
  matchesTrigger,
  parseConnectorRef,
  type ConnectorBot,
  type ConnectorEventTrigger,
  type ConnectorSourceEvent
} from '@topo-cloud/connector-contract'
import { enqueueDelivery } from '../connector/connector-delivery-queue'
import { readHostBots, readHostHello, type HostHello } from '../connector/connector-hosts'
import { getDatabase } from '../database/topo-cloud-database'
import { MINUTE_MS, WEBHOOK_LIMITS } from '../webhooks/webhook-limits'
import type { GitHubTriggerSignal } from './github-webhook-signals'
import { readGitHubLinks, type GitHubLink } from './github-links'
import { ensureGitHubThread, githubEventConversationId, type GitHubRepoRef } from './github-threads'

/** A host's GitHub rules, with what the routing needs of its account. */
export type GitHubRuleHost = {
  host: HostHello
  rules: ConnectorEventTrigger[]
  bots: ConnectorBot[]
  links: GitHubLink[]
}

// GitHub's own reports, and endings of a pull request: these start a bot even when its owner (whom it
// works as) did them.
const OWNER_REPORTED_EVENTS = new Set([
  'ci_failed',
  'ci_passed',
  'ci_finished',
  'pr_conflicted',
  'pr_merged',
  'pr_closed',
  'deploy_finished',
  'security_alert',
  'workflow_finished'
])

// The actor no event has: the app's own events never reach routing.
const APP_ACTOR = '\u0000topo-app'

/** Every host whose hello takes trigger deliveries and lists GitHub rules. */
export async function githubRuleHosts(): Promise<GitHubRuleHost[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute(
      `SELECT user_id, machine_id FROM connector_hosts WHERE triggers_json LIKE '%"source":"github"%'`
    )
  ).rows
  const hosts: GitHubRuleHost[] = []
  const linksOf = new Map<string, GitHubLink[]>()
  for (const row of rows) {
    const host = await readHostHello(String(row.user_id), String(row.machine_id))
    if (!host?.triggers || !host.features.includes('trigger') || !host.sources.includes('github')) {
      continue
    }
    const rules = host.triggers.filter(
      (rule): rule is ConnectorEventTrigger => rule.source === 'github'
    )
    if (rules.length === 0) {
      continue
    }
    if (!linksOf.has(host.userId)) {
      linksOf.set(host.userId, await readGitHubLinks(host.userId))
    }
    hosts.push({
      host,
      rules,
      bots: await readHostBots(host.userId, host.machineId),
      links: linksOf.get(host.userId)!
    })
  }
  return hosts
}

/** The bot is on GitHub in that installation, as its owner set it up, and not paused. */
export function botOnInstallation(
  bot: ConnectorBot | undefined,
  installationId: string
): bot is ConnectorBot {
  return (
    bot !== undefined &&
    !bot.paused &&
    (bot.sharedAppWorkspaces ?? []).some(
      (row) => row.source === 'github' && row.workspaceId === installationId
    )
  )
}

export const repoPlaceRef = (repo: GitHubRepoRef) => `github:${repo.installationId}:${repo.repoId}`
export const subjectRef = (repo: GitHubRepoRef, number: number) => `${repoPlaceRef(repo)}:${number}`

/** The event as the contract's matcher reads it: names as people write them, and refs. */
export function githubSourceEvent(signal: GitHubTriggerSignal): ConnectorSourceEvent {
  return {
    source: 'github',
    event: signal.event,
    actorId: signal.actorId,
    in: signal.repo.fullName,
    inRef: repoPlaceRef(signal.repo),
    ...(signal.subject
      ? {
          subject: `${signal.repo.fullName}#${signal.subject.number}`,
          subjectRef: subjectRef(signal.repo, signal.subject.number)
        }
      : {}),
    ...(signal.text === undefined ? {} : { text: signal.text }),
    ...(signal.label === undefined ? {} : { label: signal.label }),
    ...(signal.run === undefined ? {} : { run: signal.run })
  }
}

/** Whether an owner-relative event (a mention, a review request, an assignment) is this owner's. */
function isForOwner(signal: GitHubTriggerSignal, links: readonly GitHubLink[]): boolean {
  const target = signal.forOwner
  if (!target) {
    return true
  }
  return links.some(
    (link) =>
      target.githubIds.includes(link.githubUserId) ||
      target.logins.includes(link.login.toLowerCase())
  )
}

const deliveryIdOf = (key: string, ruleId: string, botId: string) =>
  `gh-${createHash('sha256').update(`${key}\0${ruleId}\0${botId}`).digest('base64url')}`

/** The rule takes the signal for this bot, under its owner's own-events limits. */
export function ruleTakes(
  rule: ConnectorEventTrigger,
  signal: GitHubTriggerSignal,
  bot: ConnectorBot | undefined,
  links: readonly GitHubLink[]
): { fromOwner: boolean } | null {
  if (rule.event !== signal.event || !botOnInstallation(bot, signal.repo.installationId)) {
    return null
  }
  if (!isForOwner(signal, links)) {
    return null
  }
  const ownerIds = links.map((link) => link.githubUserId)
  const fromOwner = ownerIds.includes(signal.actorId)
  if (
    fromOwner &&
    !OWNER_REPORTED_EVENTS.has(signal.event) &&
    !(signal.event === 'pr_opened' && rule.fromOwner)
  ) {
    return null
  }
  const matched = matchesTrigger(rule, githubSourceEvent(signal), {
    ownerUserId: fromOwner ? signal.actorId : (ownerIds[0] ?? APP_ACTOR),
    botUserId: APP_ACTOR
  })
  return matched ? { fromOwner } : null
}

/** Queues each signal for every rule that takes it; how many deliveries went out. */
export async function routeGitHubTriggers(
  signals: readonly GitHubTriggerSignal[],
  hosts: readonly GitHubRuleHost[],
  now = Date.now()
): Promise<number> {
  let queued = 0
  for (const { host, rules, bots, links } of hosts) {
    for (const rule of rules) {
      const bot = bots.find((entry) => entry.id === rule.botId)
      for (const signal of signals) {
        const taken = ruleTakes(rule, signal, bot, links)
        if (!taken || !bot) {
          continue
        }
        const conversation =
          rule.inThread && signal.subject
            ? {
                source: 'github' as const,
                externalId: (
                  await ensureGitHubThread(
                    {
                      userId: host.userId,
                      machineId: host.machineId,
                      botId: bot.id,
                      repo: signal.repo,
                      number: signal.subject.number,
                      kind: signal.subject.kind
                    },
                    now
                  )
                ).externalId
              }
            : { source: 'github' as const, externalId: githubEventConversationId(signal.key) }
        const waitMs = Math.min(
          Math.max(rule.graceMinutes * MINUTE_MS, WEBHOOK_LIMITS.minTriggerWaitMs),
          CONNECTOR_LIMITS.maxTriggerWaitMs
        )
        const added = await enqueueDelivery(
          {
            userId: host.userId,
            machineId: host.machineId,
            deliveryId: deliveryIdOf(signal.key, rule.id, bot.id),
            kind: 'trigger',
            conversation,
            expiresAt: now + waitMs,
            fields: {
              automationId: rule.automationId,
              triggerId: rule.id,
              botId: bot.id,
              ...(rule.inThread && signal.subject ? { inThread: true } : {}),
              event: triggerEvent(signal, taken.fromOwner)
            },
            requiresFeatures: ['trigger'],
            requiresSource: 'github'
          },
          now
        )
        queued += added ? 1 : 0
      }
    }
  }
  return queued
}

function triggerEvent(signal: GitHubTriggerSignal, fromOwner: boolean) {
  const place = signal.subject
    ? `${signal.repo.fullName}#${signal.subject.number}`
    : signal.repo.fullName
  return {
    key: signal.key.slice(0, 256),
    actorId: signal.actorId,
    ...(fromOwner ? { fromOwner: true } : {}),
    ...(signal.pr && signal.event === 'pr_opened'
      ? {
          pr: {
            repoId: signal.repo.repoId,
            number: signal.pr.number,
            headRef: signal.pr.headRef,
            headSha: signal.pr.headSha,
            ...(signal.pr.headRepoId ? { headRepoId: signal.pr.headRepoId } : {})
          }
        }
      : {}),
    ...(signal.subject ? { subject: place } : {}),
    occurredAt: signal.occurredAt,
    actor: signal.actorLogin.slice(0, CONNECTOR_LIMITS.maxDisplayTextLength),
    place: place.slice(0, CONNECTOR_LIMITS.maxDisplayTextLength),
    ...(signal.url ? { url: signal.url } : {}),
    ...(signal.text === undefined
      ? {}
      : { text: signal.text.slice(0, CONNECTOR_LIMITS.maxTriggerTextLength) })
  }
}

/**
 * The pull requests a host's rules follow for an event (ci_passed, ci_finished, pr_conflicted all
 * name one with subject=), in this repository: by name ("owner/name#12") or ref.
 */
export function followedPullRequests(
  hosts: readonly GitHubRuleHost[],
  repo: GitHubRepoRef,
  events: readonly string[]
): number[] {
  const numbers = new Set<number>()
  for (const { rules } of hosts) {
    for (const rule of rules) {
      if (!events.includes(rule.event) || !rule.subject) {
        continue
      }
      const ref = parseConnectorRef(rule.subject)
      if (ref) {
        if (ref.source === 'github' && ref.containerId === repo.repoId && ref.threadId) {
          numbers.add(Number(ref.threadId))
        }
        continue
      }
      const named = /^(.+)#(\d+)$/.exec(rule.subject.trim())
      if (named && named[1]!.toLowerCase() === repo.fullName.toLowerCase()) {
        numbers.add(Number(named[2]))
      }
    }
  }
  return [...numbers].filter((number) => Number.isInteger(number) && number > 0)
}
