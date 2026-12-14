// Checks, statuses, workflow runs, deployments and security alerts.
import { at, clip, type GitHubMappingContext } from './github-event-mapping-context'
import type {
  GitHubCheckRun,
  GitHubCheckSuite,
  GitHubDeploymentStatus,
  GitHubSecurityAlert,
  GitHubWebhookPayload,
  GitHubWorkflowRun
} from './github-webhook-payload'
import { FAILING_CONCLUSIONS } from './github-webhook-signals'

const prNumbersOf = (entries: { number: number }[] | undefined) =>
  (entries ?? []).map((entry) => Number(entry.number))

export function mapCheckRunEvent(
  context: GitHubMappingContext,
  payload: GitHubWebhookPayload
): void {
  const run = payload.check_run as GitHubCheckRun
  if (payload.action !== 'completed') {
    return
  }
  ciEnded(context, {
    sha: run.head_sha,
    name: run.name,
    conclusion: run.conclusion,
    url: run.html_url,
    prNumbers: prNumbersOf(run.pull_requests),
    occurredAt: at(run.completed_at, context.now)
  })
}

export function mapCheckSuiteEvent(
  { mapped, repo, now }: GitHubMappingContext,
  payload: GitHubWebhookPayload
): void {
  const suite = payload.check_suite as GitHubCheckSuite
  if (payload.action === 'completed' && suite.head_sha) {
    mapped.states.push({
      kind: 'ci',
      repo,
      sha: suite.head_sha,
      prNumbers: prNumbersOf(suite.pull_requests),
      occurredAt: now
    })
  }
}

export function mapStatusEvent(context: GitHubMappingContext, payload: GitHubWebhookPayload): void {
  if (payload.state === 'pending') {
    return
  }
  ciEnded(context, {
    sha: payload.sha,
    name: payload.context,
    conclusion: payload.state ?? '',
    url: payload.target_url ?? undefined,
    prNumbers: [],
    occurredAt: at(payload.updated_at, context.now)
  })
}

export function mapWorkflowRunEvent(
  context: GitHubMappingContext,
  payload: GitHubWebhookPayload
): void {
  const { mapped, repo, actor, now } = context
  const run = payload.workflow_run as GitHubWorkflowRun
  if (payload.action !== 'completed') {
    return
  }
  const conclusion = String(run.conclusion ?? 'unknown')
  mapped.triggers.push({
    event: 'workflow_finished',
    key: `workflow_finished:${repo.repoId}:${run.id}:${run.run_attempt ?? 1}`,
    repo,
    ...actor,
    occurredAt: at(run.updated_at, now),
    url: run.html_url,
    run: String(run.id),
    text: clip(
      `[conclusion=${conclusion}] ${run.name ?? 'workflow'} #${run.run_number ?? ''} on ${run.head_branch ?? run.head_sha}`
    )
  })
  ciEnded(context, {
    sha: run.head_sha,
    name: run.name,
    conclusion,
    url: run.html_url,
    prNumbers: prNumbersOf(run.pull_requests),
    occurredAt: at(run.updated_at, now)
  })
}

export function mapDeploymentStatusEvent(
  { repo, deliveryId, signal }: GitHubMappingContext,
  payload: GitHubWebhookPayload
): void {
  const status = payload.deployment_status as GitHubDeploymentStatus
  const state = String(status.state ?? '')
  if (!['success', 'failure', 'error', 'inactive'].includes(state)) {
    return
  }
  const environment = status.environment ?? payload.deployment?.environment ?? 'deployment'
  signal('deploy_finished', {
    key: `deploy_finished:${repo.repoId}:${status.id ?? deliveryId}`,
    url: status.target_url || status.log_url || undefined,
    text: clip(`${environment}: ${state}${status.description ? ` (${status.description})` : ''}`)
  })
}

export function mapSecurityAlertEvent(
  { repo, deliveryId, signal }: GitHubMappingContext,
  eventName: string,
  payload: GitHubWebhookPayload
): void {
  const alert = payload.alert as GitHubSecurityAlert
  if (payload.action !== 'created') {
    return
  }
  const what =
    eventName === 'dependabot_alert'
      ? `Dependabot: ${alert.security_advisory?.summary ?? alert.dependency?.package?.name ?? 'alert'} (${alert.security_advisory?.severity ?? 'unknown'})`
      : eventName === 'code_scanning_alert'
        ? `Code scanning: ${alert.rule?.description ?? alert.rule?.id ?? 'alert'} (${alert.rule?.security_severity_level ?? alert.rule?.severity ?? 'unknown'})`
        : `Secret scanning: ${alert.secret_type_display_name ?? alert.secret_type ?? 'secret'}`
  signal('security_alert', {
    key: `security_alert:${eventName}:${repo.repoId}:${alert.number ?? deliveryId}`,
    url: alert.html_url,
    text: clip(what)
  })
}

// A check, status or run ended: a failure is ci_failed (once per commit), and any end may settle a
// followed pull request's CI.
function ciEnded(
  { mapped, repo, actor }: GitHubMappingContext,
  ended: {
    sha: string | undefined
    name: string | undefined
    conclusion: string
    url?: string
    prNumbers: number[]
    occurredAt: number
  }
) {
  if (!ended.sha) {
    return
  }
  if (FAILING_CONCLUSIONS.has(ended.conclusion)) {
    const base = {
      event: 'ci_failed',
      key: `ci_failed:${repo.repoId}:${ended.sha}`,
      repo,
      ...actor,
      occurredAt: ended.occurredAt,
      ...(ended.url ? { url: ended.url } : {}),
      text: clip(`${ended.name}: ${ended.conclusion} on ${ended.sha.slice(0, 7)}`)
    }
    mapped.triggers.push(base)
    for (const number of ended.prNumbers) {
      mapped.triggers.push({ ...base, subject: { number, kind: 'pull_request' } })
    }
  }
  mapped.states.push({
    kind: 'ci',
    repo,
    sha: ended.sha,
    prNumbers: ended.prNumbers,
    occurredAt: ended.occurredAt
  })
}
