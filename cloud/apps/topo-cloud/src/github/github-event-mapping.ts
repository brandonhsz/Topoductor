// A GitHub webhook as what Topo does with it: the trigger events it is (github.<event> rules), the CI
// and pull request changes that may make a followed pull request's state, the asks of a bot it
// carries, and the pull request events a bot owner's machine may take. Pure: no reads, no writes.
import type { PrEventType } from '@topo-cloud/connector-contract'
import type { GitHubRepoRef, GitHubSubjectKind } from './github-threads'

export type GitHubSubject = {
  number: number
  kind: GitHubSubjectKind
  title?: string
  url?: string
}

/** One github.<event> as a rule sees it, before it is matched. */
export type GitHubTriggerSignal = {
  event: string
  // The run's key: one run per key.
  key: string
  repo: GitHubRepoRef
  subject?: GitHubSubject
  actorId: string
  actorLogin: string
  occurredAt: number
  url?: string
  text?: string
  label?: string
  run?: string
  // pr_opened: the pull request's head, so the machine can tell its own workers' from the owner's.
  pr?: { number: number; headRef: string; headSha: string; headRepoId?: string }
  // Owner-relative events (mentioned, review_requested, assigned): only bots whose owner is one of these.
  forOwner?: { githubIds: string[]; logins: string[] }
}

/** Something that may change a followed pull request's CI or mergeability. */
export type GitHubStateSignal =
  | { kind: 'ci'; repo: GitHubRepoRef; sha: string; prNumbers: number[]; occurredAt: number }
  | { kind: 'pr_changed'; repo: GitHubRepoRef; number: number; occurredAt: number }
  | { kind: 'base_moved'; repo: GitHubRepoRef; baseRef: string; occurredAt: number }

/** A person's words that may ask a bot: a comment, a review or an issue's body. */
export type GitHubAsk = {
  key: string
  repo: GitHubRepoRef
  subject: GitHubSubject & { body?: string; headRef?: string }
  commentId: string | null
  commentKind: 'issue_comment' | 'review_comment' | 'review' | 'issue' | 'pull_request'
  body: string
  author: { id: string; login: string; avatarUrl?: string }
  url?: string
  occurredAt: number
}

/** A pull request event for the machines of its author's Topo account (pr_event deliveries). */
export type GitHubPrSignal = {
  key: string
  type: PrEventType
  repo: GitHubRepoRef
  number: number
  headRef: string
  headSha: string
  authorId: string
  actorLogin: string
  actorId: string
  fork: boolean
  check?: string
  reviewState?: string
  url?: string
  text?: string
  occurredAt: number
}

export type GitHubInstallationChange =
  | { kind: 'saved'; installation: unknown }
  | { kind: 'deleted'; installationId: string }

export type MappedGitHubWebhook = {
  triggers: GitHubTriggerSignal[]
  states: GitHubStateSignal[]
  asks: GitHubAsk[]
  prEvents: GitHubPrSignal[]
  installations: GitHubInstallationChange[]
}

type Json = Record<string, any>

// How a check, status or run ended without passing: each counts as a failure (ci_failed's words).
export const FAILING_CONCLUSIONS = new Set([
  'failure',
  'cancelled',
  'timed_out',
  'action_required',
  'startup_failure',
  'error'
])
export const PASSING_CONCLUSIONS = new Set(['success', 'neutral', 'skipped'])

const MAX_TEXT = 4096
const clip = (text: string | null | undefined) => (text ?? '').slice(0, MAX_TEXT)

function repoRef(payload: Json): GitHubRepoRef | null {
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

const at = (value: unknown, fallback: number) =>
  typeof value === 'string' && Date.parse(value) ? Date.parse(value) : fallback

// @login mentions in text, lowercase, outside code is not checked: GitHub notifies on these too.
export function mentionedLogins(text: string | null | undefined): string[] {
  const found = new Set<string>()
  for (const match of (text ?? '').matchAll(/(?:^|[^\w`])@([A-Za-z0-9][A-Za-z0-9-]{0,38})\b/g)) {
    found.add(match[1]!.toLowerCase())
  }
  return [...found]
}

const issueSubject = (issue: Json): GitHubSubject => ({
  number: issue.number,
  kind: issue.pull_request ? 'pull_request' : 'issue',
  title: issue.title,
  url: issue.html_url
})

const prSubject = (pr: Json): GitHubSubject => ({
  number: pr.number,
  kind: 'pull_request',
  title: pr.title,
  url: pr.html_url
})

/**
 * What one webhook is, for `deliveryId` (X-GitHub-Delivery). `appLogin` is the app's own bot user,
 * whose doings are never anyone's ask or trigger.
 */
export function mapGitHubWebhook(
  eventName: string,
  payload: Json,
  deliveryId: string,
  appLogin: string,
  now = Date.now()
): MappedGitHubWebhook {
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
  const sender = payload.sender as Json | undefined
  if (!repo || !sender?.id || sender.login === appLogin) {
    return mapped
  }
  const actor = { actorId: String(sender.id), actorLogin: String(sender.login) }
  const signal = (
    event: string,
    fields: Omit<
      GitHubTriggerSignal,
      'event' | 'key' | 'repo' | 'actorId' | 'actorLogin' | 'occurredAt'
    > & {
      key?: string
      occurredAt?: number
    }
  ) => {
    mapped.triggers.push({
      event,
      key: `${deliveryId}:${event}`,
      repo,
      ...actor,
      occurredAt: now,
      ...fields
    })
  }
  const mentioned = (text: string | null | undefined, fields: Parameters<typeof signal>[1]) => {
    const logins = mentionedLogins(text)
    if (logins.length > 0) {
      signal('mentioned', { ...fields, forOwner: { githubIds: [], logins } })
    }
  }
  const ask = (entry: Omit<GitHubAsk, 'key' | 'repo' | 'author' | 'occurredAt'>, author: Json) => {
    if (author?.type === 'Bot' || !author?.id) {
      return
    }
    mapped.asks.push({
      key: `${deliveryId}:ask`,
      repo,
      author: {
        id: String(author.id),
        login: String(author.login),
        ...(author.avatar_url ? { avatarUrl: author.avatar_url } : {})
      },
      occurredAt: now,
      ...entry
    })
  }
  const prSignal = (pr: Json, type: PrEventType, fields: Partial<GitHubPrSignal> = {}) => {
    if (!pr?.head?.sha || !pr.user?.id) {
      return
    }
    mapped.prEvents.push({
      key: `${deliveryId}:${type}`,
      type,
      repo,
      number: pr.number,
      headRef: pr.head.ref,
      headSha: pr.head.sha,
      authorId: String(pr.user.id),
      ...actor,
      fork: Boolean(pr.head.repo && pr.head.repo.id !== pr.base?.repo?.id),
      url: pr.html_url,
      occurredAt: now,
      ...fields
    })
  }
  // Another GitHub App's post, even one shown as a person's, asks nothing and starts nothing.
  const viaApp = (item: Json | undefined) => Boolean(item?.performed_via_github_app)

  switch (eventName) {
    case 'issues': {
      const issue = payload.issue as Json
      if (viaApp(issue)) {
        break
      }
      const subject = issueSubject(issue)
      const base = { subject, url: issue.html_url }
      if (payload.action === 'opened') {
        signal('issue_opened', { ...base, text: clip(`${issue.title}\n\n${issue.body ?? ''}`) })
        mentioned(issue.body, { ...base, text: clip(issue.body) })
        ask(
          {
            subject: { ...subject, body: issue.body ?? '' },
            commentId: null,
            commentKind: 'issue',
            body: issue.body ?? '',
            url: issue.html_url
          },
          issue.user
        )
      } else if (payload.action === 'closed') {
        signal('issue_closed', { ...base, text: clip(issue.title) })
      } else if (payload.action === 'labeled' && payload.label?.name) {
        signal('labeled', { ...base, label: payload.label.name, text: payload.label.name })
      } else if (payload.action === 'assigned' && payload.assignee?.id) {
        signal('assigned', {
          ...base,
          text: clip(issue.title),
          forOwner: { githubIds: [String(payload.assignee.id)], logins: [] }
        })
      }
      break
    }
    case 'issue_comment': {
      const comment = payload.comment as Json
      const issue = payload.issue as Json
      if (payload.action !== 'created' || viaApp(comment) || comment.user?.login === appLogin) {
        break
      }
      const subject = issueSubject(issue)
      const base = { subject, url: comment.html_url, text: clip(comment.body) }
      signal('comment', base)
      mentioned(comment.body, base)
      ask(
        {
          subject: { ...subject, body: issue.body ?? '' },
          commentId: String(comment.id),
          commentKind: 'issue_comment',
          body: comment.body ?? '',
          url: comment.html_url
        },
        comment.user
      )
      if (issue.pull_request) {
        // The issue payload has no head; the router reads it when a machine takes pr_event.
        mapped.prEvents.push({
          key: `${deliveryId}:comment`,
          type: 'comment',
          repo,
          number: issue.number,
          headRef: '',
          headSha: '',
          authorId: String(issue.user?.id ?? ''),
          ...actor,
          fork: false,
          url: comment.html_url,
          text: clip(comment.body),
          occurredAt: now
        })
      }
      break
    }
    case 'pull_request': {
      const pr = payload.pull_request as Json
      const subject = prSubject(pr)
      const base = { subject, url: pr.html_url }
      switch (payload.action) {
        case 'opened':
          signal('pr_opened', {
            ...base,
            text: clip(`${pr.title}\n\n${pr.body ?? ''}`),
            pr: {
              number: pr.number,
              headRef: pr.head.ref,
              headSha: pr.head.sha,
              ...(pr.head.repo?.id ? { headRepoId: String(pr.head.repo.id) } : {})
            }
          })
          mentioned(pr.body, { ...base, text: clip(pr.body) })
          ask(
            {
              subject: { ...subject, body: pr.body ?? '', headRef: pr.head.ref },
              commentId: null,
              commentKind: 'pull_request',
              body: pr.body ?? '',
              url: pr.html_url
            },
            pr.user
          )
          mapped.states.push({ kind: 'pr_changed', repo, number: pr.number, occurredAt: now })
          break
        case 'synchronize':
          signal('pr_pushed', {
            ...base,
            text: clip(`${pr.title} @ ${String(pr.head.sha).slice(0, 7)}`)
          })
          mapped.states.push({ kind: 'pr_changed', repo, number: pr.number, occurredAt: now })
          break
        case 'reopened':
          prSignal(pr, 'reopened')
          mapped.states.push({ kind: 'pr_changed', repo, number: pr.number, occurredAt: now })
          break
        case 'edited':
          if (payload.changes?.base) {
            mapped.states.push({ kind: 'pr_changed', repo, number: pr.number, occurredAt: now })
          }
          break
        case 'closed':
          if (pr.merged) {
            signal('pr_merged', { ...base, text: clip(pr.title) })
            prSignal(pr, 'merged')
            mapped.states.push({ kind: 'base_moved', repo, baseRef: pr.base.ref, occurredAt: now })
          } else {
            signal('pr_closed', { ...base, text: clip(pr.title) })
            prSignal(pr, 'closed')
          }
          break
        case 'ready_for_review':
          signal('pr_ready', { ...base, text: clip(pr.title) })
          break
        case 'labeled':
          if (payload.label?.name) {
            signal('labeled', { ...base, label: payload.label.name, text: payload.label.name })
          }
          break
        case 'assigned':
          if (payload.assignee?.id) {
            signal('assigned', {
              ...base,
              text: clip(pr.title),
              forOwner: { githubIds: [String(payload.assignee.id)], logins: [] }
            })
          }
          break
        case 'review_requested':
          // A team's request names no one person.
          if (payload.requested_reviewer?.id) {
            signal('review_requested', {
              ...base,
              text: clip(pr.title),
              forOwner: { githubIds: [String(payload.requested_reviewer.id)], logins: [] }
            })
          }
          break
      }
      break
    }
    case 'pull_request_review': {
      const review = payload.review as Json
      const pr = payload.pull_request as Json
      if (payload.action !== 'submitted' || review.user?.login === appLogin) {
        break
      }
      const subject = prSubject(pr)
      const state = String(review.state ?? '').toLowerCase()
      const base = {
        subject,
        url: review.html_url,
        text: clip(`${state}${review.body ? `: ${review.body}` : ''}`)
      }
      signal('review', base)
      mentioned(review.body, base)
      if (review.body) {
        ask(
          {
            subject: { ...subject, body: pr.body ?? '', headRef: pr.head?.ref },
            commentId: String(review.id),
            commentKind: 'review',
            body: review.body,
            url: review.html_url
          },
          review.user
        )
      }
      prSignal(pr, 'review', { reviewState: state, url: review.html_url, text: clip(review.body) })
      break
    }
    case 'pull_request_review_comment': {
      const comment = payload.comment as Json
      const pr = payload.pull_request as Json
      if (payload.action !== 'created' || viaApp(comment) || comment.user?.login === appLogin) {
        break
      }
      const subject = prSubject(pr)
      const base = { subject, url: comment.html_url, text: clip(comment.body) }
      signal('review_comment', base)
      mentioned(comment.body, base)
      ask(
        {
          subject: { ...subject, body: pr.body ?? '', headRef: pr.head?.ref },
          commentId: String(comment.id),
          commentKind: 'review_comment',
          body: comment.body ?? '',
          url: comment.html_url
        },
        comment.user
      )
      prSignal(pr, 'review_comment', { url: comment.html_url, text: clip(comment.body) })
      break
    }
    case 'check_run': {
      const run = payload.check_run as Json
      if (payload.action !== 'completed') {
        break
      }
      const prNumbers = ((run.pull_requests ?? []) as Json[]).map((entry) => Number(entry.number))
      ciEnded(mapped, repo, actor, {
        sha: run.head_sha,
        name: run.name,
        conclusion: run.conclusion,
        url: run.html_url,
        prNumbers,
        occurredAt: at(run.completed_at, now)
      })
      break
    }
    case 'check_suite': {
      const suite = payload.check_suite as Json
      if (payload.action === 'completed' && suite.head_sha) {
        mapped.states.push({
          kind: 'ci',
          repo,
          sha: suite.head_sha,
          prNumbers: ((suite.pull_requests ?? []) as Json[]).map((entry) => Number(entry.number)),
          occurredAt: now
        })
      }
      break
    }
    case 'status': {
      if (payload.state === 'pending') {
        break
      }
      ciEnded(mapped, repo, actor, {
        sha: payload.sha,
        name: payload.context,
        conclusion: payload.state,
        url: payload.target_url ?? undefined,
        prNumbers: [],
        occurredAt: at(payload.updated_at, now)
      })
      break
    }
    case 'workflow_run': {
      const run = payload.workflow_run as Json
      if (payload.action !== 'completed') {
        break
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
      ciEnded(mapped, repo, actor, {
        sha: run.head_sha,
        name: run.name,
        conclusion,
        url: run.html_url,
        prNumbers: ((run.pull_requests ?? []) as Json[]).map((entry) => Number(entry.number)),
        occurredAt: at(run.updated_at, now)
      })
      break
    }
    case 'deployment_status': {
      const status = payload.deployment_status as Json
      const state = String(status.state ?? '')
      if (!['success', 'failure', 'error', 'inactive'].includes(state)) {
        break
      }
      const environment = status.environment ?? payload.deployment?.environment ?? 'deployment'
      signal('deploy_finished', {
        key: `deploy_finished:${repo.repoId}:${status.id ?? deliveryId}`,
        url: status.target_url || status.log_url || undefined,
        text: clip(
          `${environment}: ${state}${status.description ? ` (${status.description})` : ''}`
        )
      })
      break
    }
    case 'dependabot_alert':
    case 'code_scanning_alert':
    case 'secret_scanning_alert': {
      const alert = payload.alert as Json
      if (payload.action !== 'created') {
        break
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
      break
    }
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

// A check, status or run ended: a failure is ci_failed (once per commit), and any end may settle a
// followed pull request's CI.
function ciEnded(
  mapped: MappedGitHubWebhook,
  repo: GitHubRepoRef,
  actor: { actorId: string; actorLogin: string },
  ended: {
    sha: string
    name: string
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
