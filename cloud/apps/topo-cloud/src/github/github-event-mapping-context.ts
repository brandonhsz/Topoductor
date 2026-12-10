// What every event's mapping shares: the webhook's repo and actor, and the ways to record a trigger,
// a mention, an ask or a pull request event on the mapped result.
import type { PrEventType } from '@topo-cloud/connector-contract'
import type { GitHubRepoRef } from './github-threads'
import type { GitHubIssue, GitHubPullRequest, GitHubUser } from './github-webhook-payload'
import type {
  GitHubAsk,
  GitHubPrSignal,
  GitHubSubject,
  GitHubTriggerSignal,
  MappedGitHubWebhook
} from './github-webhook-signals'

const MAX_TEXT = 4096
export const clip = (text: string | null | undefined) => (text ?? '').slice(0, MAX_TEXT)

export const at = (value: unknown, fallback: number) =>
  typeof value === 'string' && Date.parse(value) ? Date.parse(value) : fallback

// @login mentions in text, lowercase, outside code is not checked: GitHub notifies on these too.
export function mentionedLogins(text: string | null | undefined): string[] {
  const found = new Set<string>()
  for (const match of (text ?? '').matchAll(/(?:^|[^\w`])@([A-Za-z0-9][A-Za-z0-9-]{0,38})\b/g)) {
    found.add(match[1]!.toLowerCase())
  }
  return [...found]
}

export const issueSubject = (issue: GitHubIssue): GitHubSubject => ({
  number: issue.number,
  kind: issue.pull_request ? 'pull_request' : 'issue',
  title: issue.title,
  url: issue.html_url
})

export const prSubject = (pr: GitHubPullRequest): GitHubSubject => ({
  number: pr.number,
  kind: 'pull_request',
  title: pr.title,
  url: pr.html_url
})

export type GitHubActor = { actorId: string; actorLogin: string }

type SignalFields = Omit<
  GitHubTriggerSignal,
  'event' | 'key' | 'repo' | 'actorId' | 'actorLogin' | 'occurredAt'
> & {
  key?: string
  occurredAt?: number
}

export type GitHubMappingContext = {
  mapped: MappedGitHubWebhook
  repo: GitHubRepoRef
  actor: GitHubActor
  deliveryId: string
  appLogin: string
  now: number
  signal: (event: string, fields: SignalFields) => void
  mentioned: (text: string | null | undefined, fields: SignalFields) => void
  ask: (
    entry: Omit<GitHubAsk, 'key' | 'repo' | 'author' | 'occurredAt'>,
    author: GitHubUser | null | undefined
  ) => void
  prSignal: (pr: GitHubPullRequest, type: PrEventType, fields?: Partial<GitHubPrSignal>) => void
  // Another GitHub App's post, even one shown as a person's, asks nothing and starts nothing.
  viaApp: (item: { performed_via_github_app?: unknown } | undefined) => boolean
}

export function createMappingContext(
  mapped: MappedGitHubWebhook,
  repo: GitHubRepoRef,
  actor: GitHubActor,
  deliveryId: string,
  appLogin: string,
  now: number
): GitHubMappingContext {
  const signal: GitHubMappingContext['signal'] = (event, fields) => {
    mapped.triggers.push({
      event,
      key: `${deliveryId}:${event}`,
      repo,
      ...actor,
      occurredAt: now,
      ...fields
    })
  }
  return {
    mapped,
    repo,
    actor,
    deliveryId,
    appLogin,
    now,
    signal,
    mentioned: (text, fields) => {
      const logins = mentionedLogins(text)
      if (logins.length > 0) {
        signal('mentioned', { ...fields, forOwner: { githubIds: [], logins } })
      }
    },
    ask: (entry, author) => {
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
    },
    prSignal: (pr, type, fields = {}) => {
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
    },
    viaApp: (item) => Boolean(item?.performed_via_github_app)
  }
}
