import { clip, prSubject, type GitHubMappingContext } from './github-event-mapping-context'
import type {
  GitHubComment,
  GitHubPullRequest,
  GitHubReview,
  GitHubWebhookPayload
} from './github-webhook-payload'

export function mapPullRequestEvent(
  context: GitHubMappingContext,
  payload: GitHubWebhookPayload
): void {
  const { mapped, repo, now, signal, mentioned, ask, prSignal } = context
  const pr = payload.pull_request as GitHubPullRequest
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
}

export function mapReviewEvent(context: GitHubMappingContext, payload: GitHubWebhookPayload): void {
  const { appLogin, signal, mentioned, ask, prSignal } = context
  const review = payload.review as GitHubReview
  const pr = payload.pull_request as GitHubPullRequest
  if (payload.action !== 'submitted' || review.user?.login === appLogin) {
    return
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
}

export function mapReviewCommentEvent(
  context: GitHubMappingContext,
  payload: GitHubWebhookPayload
): void {
  const { appLogin, signal, mentioned, ask, prSignal, viaApp } = context
  const comment = payload.comment as GitHubComment
  const pr = payload.pull_request as GitHubPullRequest
  if (payload.action !== 'created' || viaApp(comment) || comment.user?.login === appLogin) {
    return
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
}
