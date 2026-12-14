// pr_event deliveries: what happened on a pull request a linked GitHub user opened, for the machines of
// their Topo account that list prEvents. Never a fork's, and never the app's own doing.
import { createHash } from 'node:crypto'
import { CONNECTOR_LIMITS } from '@topo-cloud/connector-contract'
import { enqueueDelivery } from '../connector/connector-delivery-queue'
import { readHostHello } from '../connector/connector-hosts'
import { getDatabase } from '../database/topo-cloud-database'
import { githubRequest, installationToken } from './github-api'
import type { GitHubAppConfig } from './github-app-config'
import type { GitHubPrSignal } from './github-webhook-signals'
import { linksOfGitHubUser } from './github-links'
import { subjectRef } from './github-trigger-routing'

// A pull request event is worth little after a day.
const PR_EVENT_WAIT_MS = 24 * 60 * 60 * 1000

async function prEventHosts(userId: string): Promise<string[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: 'SELECT machine_id FROM connector_hosts WHERE user_id = ?',
      args: [userId]
    })
  ).rows
  const machines: string[] = []
  for (const row of rows) {
    const host = await readHostHello(userId, String(row.machine_id))
    if (host?.features.includes('prEvents') && host.sources.includes('github')) {
      machines.push(host.machineId)
    }
  }
  return machines
}

/** Queues each signal for its author's account's machines that take pull request events. */
export async function routeGitHubPrEvents(
  config: GitHubAppConfig,
  signals: readonly GitHubPrSignal[],
  now = Date.now()
): Promise<number> {
  let queued = 0
  for (const signal of signals) {
    if (signal.fork || !signal.authorId) {
      continue
    }
    const targets: { userId: string; machineId: string }[] = []
    for (const link of await linksOfGitHubUser(signal.authorId)) {
      for (const machineId of await prEventHosts(link.userId)) {
        targets.push({ userId: link.userId, machineId })
      }
    }
    if (targets.length === 0) {
      continue
    }
    let { headRef, headSha } = signal
    if (!headSha) {
      // An issue comment's payload has no head: read the pull request.
      const pull = await githubRequest<{
        head: { ref: string; sha: string; repo: { id: number } | null }
        base: { repo: { id: number } }
      }>(
        config,
        await installationToken(config, signal.repo.installationId),
        'GET',
        `/repos/${signal.repo.fullName}/pulls/${signal.number}`
      )
      if (!pull.ok || pull.json.head.repo?.id !== pull.json.base.repo.id) {
        continue
      }
      headRef = pull.json.head.ref
      headSha = pull.json.head.sha
    }
    const event = {
      key: signal.key.slice(0, 256),
      type: signal.type,
      ref: subjectRef(signal.repo, signal.number),
      repo: { id: signal.repo.repoId, fullName: signal.repo.fullName },
      number: signal.number,
      headRef,
      headSha,
      actor: signal.actorLogin.slice(0, CONNECTOR_LIMITS.maxDisplayTextLength),
      ...(signal.actorId === signal.authorId ? { fromAuthor: true } : {}),
      ...(signal.check ? { check: signal.check } : {}),
      ...(signal.reviewState ? { reviewState: signal.reviewState } : {}),
      ...(signal.url ? { url: signal.url } : {}),
      ...(signal.text ? { text: signal.text.slice(0, CONNECTOR_LIMITS.maxTriggerTextLength) } : {}),
      occurredAt: signal.occurredAt
    }
    for (const target of targets) {
      const added = await enqueueDelivery(
        {
          ...target,
          deliveryId: `ghp-${createHash('sha256').update(signal.key).digest('base64url')}`,
          kind: 'pr_event',
          conversation: {
            source: 'github',
            externalId: `ghpr-${signal.repo.repoId}-${signal.number}`
          },
          expiresAt: now + PR_EVENT_WAIT_MS,
          fields: { event },
          requiresFeatures: ['prEvents'],
          requiresSource: 'github'
        },
        now
      )
      queued += added ? 1 : 0
    }
  }
  return queued
}
