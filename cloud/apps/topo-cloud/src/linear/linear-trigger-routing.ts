// Linear events that start bot automations: matched against each linked account's hosts' hello
// rules (the contract's matchesTrigger), and queued as trigger deliveries.
import {
  CONNECTOR_LIMITS,
  formatConnectorRef,
  matchesTrigger,
  type ConnectorEventTrigger,
  type ConnectorSourceEvent
} from '@topo-cloud/connector-contract'
import { base64UrlSha256 } from '../auth/opaque-tokens'
import { enqueueDelivery } from '../connector/connector-delivery-queue'
import { readHostBots, readHostHello } from '../connector/connector-hosts'
import { getDatabase } from '../database/topo-cloud-database'
import { WEBHOOK_LIMITS } from '../webhooks/webhook-limits'
import { linearGraphql } from './linear-api'
import { linearRowOf } from './linear-bots'
import type { LinearConfig } from './linear-config'
import { issueConversationId, keepLinearConversation } from './linear-conversations'
import { workspaceLinearLinks, type LinearUserLink } from './linear-user-links'
import { linearAppToken, readLinearWorkspace } from './linear-workspaces'

export const LINEAR_TRIGGER_EVENTS = ['assigned', 'mentioned', 'issue_created', 'issue_moved'] as const
export type LinearTriggerEvent = (typeof LINEAR_TRIGGER_EVENTS)[number]

export type LinearTriggerIssue = {
  id: string
  identifier: string
  title: string
  url: string
  teamId: string
  teamKey: string
  teamName: string
  /** Undefined when the payload didn't say (a comment's issue); null when it has none. */
  projectId?: string | null
}

export type LinearHappening = {
  event: LinearTriggerEvent
  workspaceId: string
  /** Linear-Delivery: the event's key, one run per rule. */
  key: string
  actor: { id: string; name?: string }
  issue: LinearTriggerIssue
  text: string
  occurredAt: number
  /** Only the owner whose Linear user this is: the assignee (assigned). */
  forPerson?: string
  /** Only owners this text mentions (mentioned). */
  mentionsIn?: string
}

const MINUTE_MS = 60_000

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Whether a comment mentions the person: @handle, or a link to their Linear profile. */
export function mentionsLinearUser(text: string, link: Pick<LinearUserLink, 'handle'>): boolean {
  if (!link.handle) {
    return false
  }
  const handle = escapeRegExp(link.handle)
  return (
    new RegExp(`(^|[^\\w@])@${handle}(?![\\w-])`, 'i').test(text) ||
    new RegExp(`linear\\.app/[^/\\s)]+/profiles/${handle}(?![\\w-])`, 'i').test(text)
  )
}

function sourceEvent(happening: LinearHappening, projectId: string | null): ConnectorSourceEvent {
  const { workspaceId, issue } = happening
  const ref = (containerId: string, threadId?: string) =>
    formatConnectorRef({ source: 'linear', workspaceId, containerId, ...(threadId ? { threadId } : {}) })
  return {
    source: 'linear',
    event: happening.event,
    actorId: happening.actor.id,
    in: issue.teamKey,
    inRef: ref('team', issue.teamId),
    subject: issue.identifier,
    subjectRef: ref(issue.id),
    ...(projectId ? { projectRef: ref('project', projectId) } : {}),
    text: happening.text
  }
}

async function issueProjectId(
  config: LinearConfig,
  happening: LinearHappening
): Promise<string | null> {
  if (happening.issue.projectId !== undefined) {
    return happening.issue.projectId
  }
  const token = await linearAppToken(config, happening.workspaceId)
  if (!token) {
    return null
  }
  const answer = await linearGraphql<{ issue: { project: { id: string } | null } | null }>(
    token,
    'query TopoIssueProject($id: String!) { issue(id: $id) { project { id } } }',
    { id: happening.issue.id }
  )
  return answer.issue?.project?.id ?? null
}

async function accountHosts(userId: string): Promise<string[]> {
  const db = await getDatabase()
  const rows = await db.execute({
    sql: 'SELECT machine_id FROM connector_hosts WHERE user_id = ? AND triggers_json IS NOT NULL',
    args: [userId]
  })
  return rows.rows.map((row) => String(row.machine_id))
}

/** Whether this owner's rules may hear the event at all: never their own doing, and only theirs to hear. */
function reachesOwner(happening: LinearHappening, owner: LinearUserLink): boolean {
  if (happening.actor.id === owner.linearUserId) {
    return false
  }
  if (happening.forPerson !== undefined && happening.forPerson !== owner.linearUserId) {
    return false
  }
  return happening.mentionsIn === undefined || mentionsLinearUser(happening.mentionsIn, owner)
}

/** Queues a trigger for every rule the event matches; the number queued. */
export async function routeLinearHappening(
  config: LinearConfig,
  happening: LinearHappening,
  now = Date.now()
): Promise<number> {
  const workspace = await readLinearWorkspace(happening.workspaceId)
  if (!workspace?.installed || happening.actor.id === workspace.appUserId) {
    return 0
  }
  let projectId: string | null | undefined
  let queued = 0
  for (const owner of await workspaceLinearLinks(happening.workspaceId)) {
    if (!reachesOwner(happening, owner)) {
      continue
    }
    for (const machineId of await accountHosts(owner.userId)) {
      const hello = await readHostHello(owner.userId, machineId)
      const rules = (hello?.triggers ?? []).filter(
        (rule): rule is ConnectorEventTrigger =>
          rule.source === 'linear' && rule.event === happening.event
      )
      if (!hello || rules.length === 0 || !hello.features.includes('trigger')) {
        continue
      }
      const bots = await readHostBots(owner.userId, machineId)
      for (const rule of rules) {
        const bot = bots.find((entry) => entry.id === rule.botId)
        if (!bot || bot.paused || !linearRowOf(bot, happening.workspaceId)) {
          continue
        }
        if (rule.project?.length && projectId === undefined) {
          projectId = await issueProjectId(config, happening)
        }
        const matches = matchesTrigger(rule, sourceEvent(happening, projectId ?? happening.issue.projectId ?? null), {
          botUserId: workspace.appUserId ?? '',
          ownerUserId: owner.linearUserId
        })
        if (matches && (await queueTrigger(owner, machineId, rule, happening, now))) {
          queued++
        }
      }
    }
  }
  return queued
}

async function queueTrigger(
  owner: LinearUserLink,
  machineId: string,
  rule: ConnectorEventTrigger,
  happening: LinearHappening,
  now: number
): Promise<boolean> {
  const { issue } = happening
  const externalId = issueConversationId(issue.id)
  if (rule.inThread) {
    // Its run may answer on the issue: the replies route posts there.
    await keepLinearConversation(
      {
        userId: owner.userId,
        externalId,
        machineId,
        botId: rule.botId,
        workspaceId: happening.workspaceId,
        issueId: issue.id,
        issueKey: issue.identifier,
        agentSessionId: null
      },
      now
    )
  }
  const waitMs = Math.min(
    Math.max(rule.graceMinutes * MINUTE_MS, WEBHOOK_LIMITS.minTriggerWaitMs),
    CONNECTOR_LIMITS.maxTriggerWaitMs
  )
  const text = happening.text.slice(0, CONNECTOR_LIMITS.maxTriggerTextLength)
  return enqueueDelivery(
    {
      userId: owner.userId,
      machineId,
      deliveryId: `lint_${base64UrlSha256(`${happening.key}\n${rule.id}`).slice(0, 40)}`,
      kind: 'trigger',
      conversation: { source: 'linear', externalId },
      expiresAt: now + waitMs,
      fields: {
        automationId: rule.automationId,
        triggerId: rule.id,
        botId: rule.botId,
        ...(rule.inThread ? { inThread: true } : {}),
        event: {
          key: happening.key,
          actorId: happening.actor.id,
          subject: issue.identifier,
          occurredAt: happening.occurredAt,
          ...(happening.actor.name ? { actor: happening.actor.name.slice(0, CONNECTOR_LIMITS.maxDisplayTextLength) } : {}),
          place: `${issue.teamKey} ${issue.teamName}`.slice(0, CONNECTOR_LIMITS.maxDisplayTextLength),
          ...(URL.canParse(issue.url) ? { url: issue.url } : {}),
          ...(text ? { text } : {})
        }
      },
      requiresFeatures: ['trigger'],
      requiresSource: 'linear'
    },
    now
  )
}
