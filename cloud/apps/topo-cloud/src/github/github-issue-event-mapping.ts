import { clip, issueSubject, type GitHubMappingContext } from './github-event-mapping-context'
import type { GitHubComment, GitHubIssue, GitHubWebhookPayload } from './github-webhook-payload'

export function mapIssueEvent(context: GitHubMappingContext, payload: GitHubWebhookPayload): void {
  const { signal, mentioned, ask, viaApp } = context
  const issue = payload.issue as GitHubIssue
  if (viaApp(issue)) {
    return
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
}

export function mapIssueCommentEvent(
  context: GitHubMappingContext,
  payload: GitHubWebhookPayload
): void {
  const { mapped, repo, actor, deliveryId, appLogin, now, signal, mentioned, ask, viaApp } = context
  const comment = payload.comment as GitHubComment
  const issue = payload.issue as GitHubIssue
  if (payload.action !== 'created' || viaApp(comment) || comment.user?.login === appLogin) {
    return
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
}
