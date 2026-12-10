// A GitHub webhook as what Topo does with it: the trigger events it is (github.<event> rules), the CI
// and pull request changes that may make a followed pull request's state, the asks of a bot it
// carries, and the pull request events a bot owner's machine may take. Pure: no reads, no writes.
import {
  mapCheckRunEvent,
  mapCheckSuiteEvent,
  mapDeploymentStatusEvent,
  mapSecurityAlertEvent,
  mapStatusEvent,
  mapWorkflowRunEvent
} from './github-ci-event-mapping'
import { createMappingContext } from './github-event-mapping-context'
import { mapIssueCommentEvent, mapIssueEvent } from './github-issue-event-mapping'
import {
  mapPullRequestEvent,
  mapReviewCommentEvent,
  mapReviewEvent
} from './github-pull-request-event-mapping'
import type { GitHubRepoRef } from './github-threads'
import type { GitHubWebhookPayload } from './github-webhook-payload'
import type { GitHubTriggerSignal, MappedGitHubWebhook } from './github-webhook-signals'

function repoRef(payload: GitHubWebhookPayload): GitHubRepoRef | null {
  const installationId = payload.installation?.id
  const repo = payload.repository
  if (!installationId || !repo?.id || !repo.full_name) {
    return null
  }
  return {
    installationId: String(installationId),
    repoId: String(repo.id),
    fullName: repo.full_name
  }
}

/**
 * What one webhook is, for `deliveryId` (X-GitHub-Delivery). `appLogin` is the app's own bot user,
 * whose doings are never anyone's ask or trigger.
 */
export function mapGitHubWebhook(
  eventName: string,
  body: Record<string, unknown>,
  deliveryId: string,
  appLogin: string,
  now = Date.now()
): MappedGitHubWebhook {
  const payload = body as GitHubWebhookPayload
  const mapped: MappedGitHubWebhook = {
    triggers: [],
    states: [],
    asks: [],
    prEvents: [],
    installations: []
  }
  if (eventName === 'installation' || eventName === 'installation_repositories') {
    const installation = payload.installation
    if (installation?.id) {
      mapped.installations.push(
        eventName === 'installation' && payload.action === 'deleted'
          ? { kind: 'deleted', installationId: String(installation.id) }
          : { kind: 'saved', installation }
      )
    }
    return mapped
  }
  const repo = repoRef(payload)
  const sender = payload.sender
  if (!repo || !sender?.id || sender.login === appLogin) {
    return mapped
  }
  const actor = { actorId: String(sender.id), actorLogin: String(sender.login) }
  const context = createMappingContext(mapped, repo, actor, deliveryId, appLogin, now)

  switch (eventName) {
    case 'issues':
      mapIssueEvent(context, payload)
      break
    case 'issue_comment':
      mapIssueCommentEvent(context, payload)
      break
    case 'pull_request':
      mapPullRequestEvent(context, payload)
      break
    case 'pull_request_review':
      mapReviewEvent(context, payload)
      break
    case 'pull_request_review_comment':
      mapReviewCommentEvent(context, payload)
      break
    case 'check_run':
      mapCheckRunEvent(context, payload)
      break
    case 'check_suite':
      mapCheckSuiteEvent(context, payload)
      break
    case 'status':
      mapStatusEvent(context, payload)
      break
    case 'workflow_run':
      mapWorkflowRunEvent(context, payload)
      break
    case 'deployment_status':
      mapDeploymentStatusEvent(context, payload)
      break
    case 'dependabot_alert':
    case 'code_scanning_alert':
    case 'secret_scanning_alert':
      mapSecurityAlertEvent(context, eventName, payload)
      break
  }
  // Optional fields left undefined would read as present to a strict parser.
  mapped.triggers = mapped.triggers.map(
    (entry) =>
      Object.fromEntries(
        Object.entries(entry).filter(([, value]) => value !== undefined)
      ) as GitHubTriggerSignal
  )
  return mapped
}
