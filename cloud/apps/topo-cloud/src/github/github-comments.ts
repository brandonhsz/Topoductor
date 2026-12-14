// What the Topo app posts on GitHub as its own bot user: comments, a pull request review with inline
// notes, and reactions. Every bot shares the one app, so each post says which bot wrote it.
import type { ConnectorReviewComment } from '@topo-cloud/connector-contract'
import { githubCall, githubRequest, installationToken } from './github-api'
import type { GitHubAppConfig } from './github-app-config'
import type { GitHubRepoRef } from './github-threads'

// GitHub's own cap on a comment's body.
const MAX_COMMENT_CHARS = 65_000

/** The text with its bot's name under it, cut to what GitHub takes. */
export function signedBody(text: string, botName: string | null): string {
  const signature = botName ? `\n\n<sub>— ${botName.replace(/[<>]/g, '')} · Topo</sub>` : ''
  const room = MAX_COMMENT_CHARS - signature.length
  const body = text.length > room ? `${text.slice(0, room - 1)}…` : text
  return `${body}${signature}`
}

export async function postIssueComment(
  config: GitHubAppConfig,
  repo: GitHubRepoRef,
  number: number,
  body: string
): Promise<{ id: string; url: string | null }> {
  const posted = await githubCall<{ id: number; html_url?: string }>(
    config,
    await installationToken(config, repo.installationId),
    'POST',
    `/repos/${repo.fullName}/issues/${number}/comments`,
    { body }
  )
  return { id: String(posted.id), url: posted.html_url ?? null }
}

/** One review of comments; null when GitHub refuses its notes (a line outside the diff, say). */
export async function postPullRequestReview(
  config: GitHubAppConfig,
  repo: GitHubRepoRef,
  number: number,
  body: string,
  comments: readonly ConnectorReviewComment[]
): Promise<{ id: string; url: string | null } | null> {
  const answer = await githubRequest<{ id: number; html_url?: string }>(
    config,
    await installationToken(config, repo.installationId),
    'POST',
    `/repos/${repo.fullName}/pulls/${number}/reviews`,
    {
      body,
      event: 'COMMENT',
      comments: comments.map((comment) => ({
        path: comment.path,
        line: comment.line,
        side: comment.side ?? 'RIGHT',
        body: comment.body
      }))
    }
  )
  if (answer.status === 422) {
    return null
  }
  if (!answer.ok) {
    throw new Error(`GitHub refused the review: ${answer.status}`)
  }
  return { id: String(answer.json.id), url: answer.json.html_url ?? null }
}

/** Notes GitHub wouldn't take as a review, after the text, as the desktop folds them for a cloud without reviews. */
export function foldedReviewText(
  text: string,
  comments: readonly ConnectorReviewComment[]
): string {
  const notes = comments.map(
    (comment) =>
      `- \`${comment.path}:${comment.line}\`${comment.side === 'LEFT' ? ' (old)' : ''}: ${comment.body}`
  )
  return [text, '', ...notes].join('\n')
}

// A message ref's message slot: which kind of thing it is, and its id (github-mentions.ts).
export type GitHubMessageKind =
  | 'issue_comment'
  | 'review_comment'
  | 'review'
  | 'issue'
  | 'pull_request'

export const messageSlot = (kind: GitHubMessageKind, id: string | null) =>
  ({ issue_comment: 'ic', review_comment: 'rc', review: 'rv', issue: 'is', pull_request: 'is' })[
    kind
  ] + (id ?? '')

/** A reaction on an issue or pull request, or on one of its comments; reviews take none. */
export async function addReaction(
  config: GitHubAppConfig,
  repo: GitHubRepoRef,
  number: number,
  kind: GitHubMessageKind,
  commentId: string | null,
  content: string
): Promise<boolean> {
  const path =
    kind === 'issue_comment' && commentId
      ? `/repos/${repo.fullName}/issues/comments/${commentId}/reactions`
      : kind === 'review_comment' && commentId
        ? `/repos/${repo.fullName}/pulls/comments/${commentId}/reactions`
        : kind === 'issue' || kind === 'pull_request'
          ? `/repos/${repo.fullName}/issues/${number}/reactions`
          : null
  if (!path) {
    return false
  }
  const answer = await githubRequest(
    config,
    await installationToken(config, repo.installationId),
    'POST',
    path,
    { content }
  )
  return answer.ok
}
