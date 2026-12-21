// POST /v1/github/webhook: the Topo app's webhooks. Checked against X-Hub-Signature-256 over the raw
// body, taken once per X-GitHub-Delivery, then turned into trigger, ask and pull request deliveries.
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'
import { adapterSignatureValid } from '../webhooks/webhook-adapter-signatures'
import { forgetInstallationTokens } from './github-api'
import { appBotLogin, type GitHubAppConfig } from './github-app-config'
import { mapGitHubWebhook } from './github-event-mapping'
import {
  forgetInstallation,
  saveInstallation,
  type GitHubInstallationPayload
} from './github-installations'
import { routeGitHubAsks } from './github-mentions'
import { routeGitHubPrEvents } from './github-pr-events'
import { pullRequestStateSignals } from './github-pull-request-state'
import { githubRuleHosts, routeGitHubTriggers } from './github-trigger-routing'

// GitHub caps a webhook's payload at 25 MB.
const MAX_BODY_BYTES = 25 * 1024 * 1024
// Delivery ids are kept this long; GitHub redelivers only recent ones.
const DELIVERY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
const DELIVERY_ID = /^[A-Za-z0-9-]{1,128}$/
const EVENT_NAME = /^[a-z_]{1,64}$/

export type GitHubWebhookReceipt = {
  status: 'processed' | 'duplicate' | 'pong'
  queued?: number
}

export async function receiveGitHubWebhook(
  config: GitHubAppConfig,
  request: Request,
  now = Date.now()
): Promise<GitHubWebhookReceipt> {
  const rawBody = Buffer.from(await request.arrayBuffer())
  if (rawBody.byteLength > MAX_BODY_BYTES) {
    throw new HttpError(413, 'request_too_large')
  }
  if (
    !adapterSignatureValid('github', config.webhookSecret, {
      headers: request.headers,
      rawBody,
      now
    })
  ) {
    throw new HttpError(401, 'invalid_signature')
  }
  const deliveryId = request.headers.get('x-github-delivery') ?? ''
  const eventName = request.headers.get('x-github-event') ?? ''
  if (!DELIVERY_ID.test(deliveryId) || !EVENT_NAME.test(eventName)) {
    throw new HttpError(400, 'invalid_request')
  }
  if (eventName === 'ping') {
    return { status: 'pong' }
  }
  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>
  } catch {
    throw new HttpError(400, 'invalid_request')
  }
  const mapped = mapGitHubWebhook(eventName, payload, deliveryId, appBotLogin(config), now)
  // Most CI events carry nothing for Topo; they never reach the database.
  if (Object.values(mapped).every((signals) => signals.length === 0)) {
    return { status: 'processed', queued: 0 }
  }
  const db = await getDatabase()
  const taken = await db.execute({
    sql: `INSERT INTO github_webhook_deliveries (delivery_id, event, received_at) VALUES (?, ?, ?)
          ON CONFLICT DO NOTHING`,
    args: [deliveryId, eventName, now]
  })
  if (taken.rowsAffected === 0) {
    return { status: 'duplicate' }
  }
  try {
    const queued = await processGitHubWebhook(config, mapped, now)
    await db.execute({
      sql: 'DELETE FROM github_webhook_deliveries WHERE received_at < ?',
      args: [now - DELIVERY_RETENTION_MS]
    })
    return { status: 'processed', queued }
  } catch (error) {
    // Let GitHub's redelivery run it again.
    await db.execute({
      sql: 'DELETE FROM github_webhook_deliveries WHERE delivery_id = ?',
      args: [deliveryId]
    })
    throw error
  }
}

async function processGitHubWebhook(
  config: GitHubAppConfig,
  mapped: ReturnType<typeof mapGitHubWebhook>,
  now: number
): Promise<number> {
  for (const change of mapped.installations) {
    if (change.kind === 'deleted') {
      await forgetInstallation(change.installationId, now)
      forgetInstallationTokens(change.installationId)
    } else {
      await saveInstallation(change.installation as GitHubInstallationPayload, now)
    }
  }
  let queued = 0
  if (mapped.triggers.length > 0 || mapped.states.length > 0) {
    const hosts = await githubRuleHosts()
    const states =
      hosts.length > 0 && mapped.states.length > 0
        ? await pullRequestStateSignals(config, hosts, mapped.states)
        : []
    queued += await routeGitHubTriggers([...mapped.triggers, ...states], hosts, now)
  }
  queued += await routeGitHubAsks(config, mapped.asks, now)
  queued += await routeGitHubPrEvents(config, mapped.prEvents, now)
  return queued
}
