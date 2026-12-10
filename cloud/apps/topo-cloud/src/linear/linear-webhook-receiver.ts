// POST /v1/linear/webhook: the Topo app's webhook for every workspace it's installed in. Checked
// (Linear-Signature over the raw body, a recent webhookTimestamp), taken once per Linear-Delivery,
// and turned into asks (agent sessions, bot:<handle> labels) and automation triggers.
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, jsonResponse } from '../http/json-endpoint'
import { adapterSignatureValid } from '../webhooks/webhook-adapter-signatures'
import { WEBHOOK_LIMITS } from '../webhooks/webhook-limits'
import { cancelLinearAsk, continueLinearAsk, startLinearAsk, type LinearAsk } from './linear-asks'
import type { LinearConfig } from './linear-config'
import { sessionConversation } from './linear-conversations'
import {
  routeLinearHappening,
  type LinearHappening,
  type LinearTriggerIssue
} from './linear-trigger-routing'
import {
  LinearAgentSessionEventSchema,
  LinearCommentDataSchema,
  LinearEntityEventSchema,
  LinearIssueDataSchema,
  type LinearAgentSessionEvent,
  type LinearEntityEvent,
  type LinearIssueData
} from './linear-webhook-payloads'
import { markLinearUninstalled } from './linear-workspaces'

const MAX_BODY_BYTES = 1024 * 1024
const DELIVERY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
const BOT_LABEL = /^bot:([a-z0-9]+(?:-[a-z0-9]+)*)$/i

async function readRawBody(request: Request): Promise<Buffer> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
    throw new HttpError(413, 'request_too_large')
  }
  const body = Buffer.from(await request.arrayBuffer())
  if (body.byteLength > MAX_BODY_BYTES) {
    throw new HttpError(413, 'request_too_large')
  }
  return body
}

/** True the first time a delivery id is seen. */
async function firstDelivery(deliveryId: string, now: number): Promise<boolean> {
  const db = await getDatabase()
  const [, inserted] = await db.batch(
    [
      {
        sql: 'DELETE FROM linear_webhook_deliveries WHERE received_at < ?',
        args: [now - DELIVERY_RETENTION_MS]
      },
      {
        sql: 'INSERT INTO linear_webhook_deliveries (delivery_id, received_at) VALUES (?, ?) ON CONFLICT DO NOTHING',
        args: [deliveryId, now]
      }
    ],
    'write'
  )
  return inserted?.rowsAffected === 1
}

async function forgetDelivery(deliveryId: string): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: 'DELETE FROM linear_webhook_deliveries WHERE delivery_id = ?',
    args: [deliveryId]
  })
}

export async function receiveLinearWebhook(
  config: LinearConfig,
  request: Request,
  now = Date.now()
): Promise<Response> {
  const rawBody = await readRawBody(request)
  if (
    !adapterSignatureValid('linear', config.webhookSecret, {
      headers: request.headers,
      rawBody,
      now
    })
  ) {
    throw new HttpError(401, 'invalid_signature')
  }
  let payload: { type?: unknown; webhookTimestamp?: unknown; webhookId?: unknown }
  try {
    payload = JSON.parse(rawBody.toString('utf8')) as typeof payload
  } catch {
    throw new HttpError(400, 'invalid_request')
  }
  // Linear signs the timestamp inside the body; a replay without one is refused too.
  if (
    typeof payload.webhookTimestamp !== 'number' ||
    Math.abs(now - payload.webhookTimestamp) > WEBHOOK_LIMITS.signatureToleranceMs
  ) {
    throw new HttpError(401, 'invalid_signature')
  }
  const deliveryId =
    request.headers.get('linear-delivery') ??
    `${String(payload.webhookId)}:${payload.webhookTimestamp}`
  if (!(await firstDelivery(deliveryId, now))) {
    return jsonResponse({ status: 'duplicate' })
  }
  try {
    await handleLinearEvent(config, payload, deliveryId, now)
  } catch (error) {
    // Linear retries a failed delivery; let the retry act.
    await forgetDelivery(deliveryId)
    throw error
  }
  return jsonResponse({ status: 'ok' })
}

async function handleLinearEvent(
  config: LinearConfig,
  payload: { type?: unknown },
  key: string,
  now: number
): Promise<void> {
  switch (payload.type) {
    case 'AgentSessionEvent': {
      const event = LinearAgentSessionEventSchema.safeParse(payload).data
      return event ? handleAgentSession(config, event, key, now) : undefined
    }
    case 'Issue':
    case 'Comment': {
      const event = LinearEntityEventSchema.safeParse(payload).data
      return event ? handleEntityEvent(config, event, key, now) : undefined
    }
    case 'OAuthApp': {
      const { action, organizationId } = payload as { action?: unknown; organizationId?: unknown }
      if (action === 'revoked' && typeof organizationId === 'string') {
        await markLinearUninstalled(organizationId, now)
      }
      break
    }
    default:
      break
  }
}

async function handleAgentSession(
  config: LinearConfig,
  event: LinearAgentSessionEvent,
  key: string,
  now: number
): Promise<void> {
  const { agentSession: session, agentActivity: activity } = event
  const issue = session.issue
  if (!issue) {
    return
  }
  const prompter = activity?.user ?? (activity?.userId ? { id: activity.userId } : null)
  const asker =
    (event.action === 'prompted' ? prompter : null) ??
    session.creator ??
    (session.creatorId ? { id: session.creatorId } : null)
  if (!asker) {
    return
  }
  const ask: LinearAsk = {
    workspaceId: event.organizationId,
    asker,
    issue,
    place: { kind: 'session', sessionId: session.id, url: session.url },
    text:
      event.action === 'prompted'
        ? (activity?.content?.body ?? activity?.body ?? '')
        : (session.comment?.body ?? ''),
    context: event.promptContext,
    key
  }
  if (event.action === 'created') {
    return startLinearAsk(config, ask, now)
  }
  if (event.action !== 'prompted') {
    return
  }
  const conversation = await sessionConversation(session.id)
  if (!conversation) {
    return startLinearAsk(config, ask, now)
  }
  if (activity?.signal === 'stop') {
    return cancelLinearAsk(conversation, key, now)
  }
  return continueLinearAsk(config, ask, conversation, now)
}

function triggerIssue(
  issue: {
    id: string
    identifier: string
    title: string
    url: string
    teamId: string
    team?: { key: string; name: string } | null
  },
  projectId?: string | null
): LinearTriggerIssue | null {
  return issue.team
    ? {
        id: issue.id,
        identifier: issue.identifier,
        title: issue.title,
        url: issue.url,
        teamId: issue.teamId,
        teamKey: issue.team.key,
        teamName: issue.team.name,
        ...(projectId === undefined ? {} : { projectId })
      }
    : null
}

function issueText(issue: LinearIssueData): string {
  return issue.description ? `${issue.title}\n\n${issue.description}` : issue.title
}

/** The bot:<handle> labels the update added (every one, on create). */
function addedBotLabels(event: LinearEntityEvent, issue: LinearIssueData): string[] {
  const before = event.updatedFrom?.labelIds
  if (event.action === 'update' && !Array.isArray(before)) {
    return []
  }
  const had = new Set(Array.isArray(before) ? before.map(String) : [])
  return issue.labels.flatMap((label) => {
    const handle = BOT_LABEL.exec(label.name)?.[1]
    return handle && !had.has(label.id) ? [handle.toLowerCase()] : []
  })
}

async function handleEntityEvent(
  config: LinearConfig,
  event: LinearEntityEvent,
  key: string,
  now: number
): Promise<void> {
  // A person did it: an integration's or app's change starts nothing, Topo's own least of all.
  const actor = event.actor
  if (!actor || (actor.type !== undefined && actor.type !== 'user')) {
    return
  }
  const occurredAt = Date.parse(event.createdAt ?? '') || now
  const base = { workspaceId: event.organizationId, key, actor, occurredAt }
  const happenings: LinearHappening[] = []
  if (event.type === 'Comment') {
    const comment = LinearCommentDataSchema.safeParse(event.data).data
    const issue = comment?.issue && triggerIssue(comment.issue)
    if (event.action === 'create' && comment && issue && comment.botActor == null) {
      happenings.push({
        ...base,
        event: 'mentioned',
        issue,
        text: comment.body,
        mentionsIn: comment.body
      })
    }
  } else {
    const data = LinearIssueDataSchema.safeParse(event.data).data
    const issue = data && triggerIssue(data, data.projectId ?? null)
    if (!data || !issue) {
      return
    }
    const changed = (field: string) => event.updatedFrom != null && field in event.updatedFrom
    if (event.action === 'create') {
      happenings.push({ ...base, event: 'issue_created', issue, text: issueText(data) })
    }
    if (event.action === 'update' && changed('stateId') && data.state) {
      happenings.push({
        ...base,
        event: 'issue_moved',
        issue,
        text: `Moved to ${data.state.name}: ${data.title}`
      })
    }
    if (data.assigneeId && (event.action === 'create' || changed('assigneeId'))) {
      happenings.push({
        ...base,
        event: 'assigned',
        issue,
        text: issueText(data),
        forPerson: data.assigneeId
      })
    }
    for (const handle of addedBotLabels(event, data)) {
      await startLinearAsk(
        config,
        {
          workspaceId: event.organizationId,
          asker: actor,
          issue: data,
          place: { kind: 'issue' },
          text: `Added the bot:${handle} label to ${data.identifier}.`,
          handle,
          key: `${key}:${handle}`
        },
        now
      )
    }
  }
  for (const happening of happenings) {
    await routeLinearHappening(config, happening, now)
  }
}
