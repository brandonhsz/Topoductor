// What Topo reads out of a GitHub webhook: trigger, state, ask, pull request and installation signals.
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
