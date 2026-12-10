// The shared verbs (action-messages.ts) on GitHub, as a bot through the Topo app: find a repository,
// issue or pull request as a ref (what rules name), list its installations as places, read and comment
// on an issue or pull request, and react to it or a comment.
import {
  CONNECTOR_WORKSPACE_CONTAINER,
  parseConnectorRef,
  type ConnectorActionRequest,
  type ConnectorActionResponse,
  type ConnectorBot,
  type ConnectorSourceCapabilities,
  type ConnectorWorkspaceView
} from '@topo-cloud/connector-contract'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { readHostBots } from '../connector/connector-hosts'
import { githubRequest, installationToken } from './github-api'
import type { GitHubAppConfig } from './github-app-config'
import {
  addReaction,
  postIssueComment,
  signedBody,
  type GitHubMessageKind
} from './github-comments'
import { installationRepositories, readInstallation } from './github-installations'
import { githubPostedBefore, mentionNotices, rememberGitHubPost } from './github-replies'
import type { GitHubRepoRef } from './github-threads'
import { repoPlaceRef, subjectRef } from './github-trigger-routing'

type Refused = Extract<ConnectorActionResponse, { ok: false }>
const refuse = (refusal: string, message: string): Refused => ({ ok: false, refusal, message })

// A repository, issue or pull request as people write it: owner/name, owner/name#12, or its link.
// Owners take no dots, so another service's link (linear.app/…) never reads as one.
const GITHUB_NAME =
  /^(?:https?:\/\/(?:www\.)?github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]*)\/([\w.-]+?)(?:\.git)?(?:(?:\/(?:pull|issues)\/|#)(\d+))?(?:[/?#].*)?$/i

/** Whether a ref or input is GitHub's to answer. */
export function isGitHubInput(input: string): boolean {
  const ref = parseConnectorRef(input)
  return ref ? ref.source === 'github' : GITHUB_NAME.test(input.trim())
}

function botInstallations(bot: ConnectorBot): string[] {
  return (bot.sharedAppWorkspaces ?? []).flatMap((row) =>
    row.source === 'github' ? [row.workspaceId] : []
  )
}

async function callerBot(caller: ConnectorCaller, botId: string): Promise<ConnectorBot | null> {
  return (
    (await readHostBots(caller.userId, caller.machineId)).find((bot) => bot.id === botId) ?? null
  )
}

type RepoAnswer = { id: number; full_name: string }

/** The repository through the first of the bot's installations that reaches it. */
async function reachRepo(
  config: GitHubAppConfig,
  installations: readonly string[],
  path: string
): Promise<GitHubRepoRef | null> {
  for (const installationId of installations) {
    const token = await installationToken(config, installationId).catch(() => null)
    const answer = token ? await githubRequest<RepoAnswer>(config, token, 'GET', path) : null
    if (answer?.ok) {
      return { installationId, repoId: String(answer.json.id), fullName: answer.json.full_name }
    }
  }
  return null
}

type Target = { repo: GitHubRepoRef; number?: number; message?: string }

/** What a ref or input names, reached through the bot's installations; null when none reaches it. */
async function resolveTarget(
  config: GitHubAppConfig,
  bot: ConnectorBot,
  input: string
): Promise<Target | null> {
  const installations = botInstallations(bot)
  const ref = parseConnectorRef(input)
  if (ref) {
    if (ref.source !== 'github' || !/^\d+$/.test(ref.containerId)) {
      return null
    }
    // A reinstall changes the installation id while the repository stays.
    const order = [ref.workspaceId, ...installations.filter((id) => id !== ref.workspaceId)].filter(
      (id) => installations.includes(id)
    )
    const repo = await reachRepo(config, order, `/repositories/${ref.containerId}`)
    const number = ref.threadId && /^\d+$/.test(ref.threadId) ? Number(ref.threadId) : undefined
    return repo
      ? {
          repo,
          ...(number ? { number } : {}),
          ...(ref.messageId ? { message: ref.messageId } : {})
        }
      : null
  }
  const named = GITHUB_NAME.exec(input.trim())
  if (!named) {
    return null
  }
  const repo = await reachRepo(
    config,
    installations,
    `/repos/${encodeURIComponent(named[1]!)}/${encodeURIComponent(named[2]!)}`
  )
  return repo ? { repo, ...(named[3] ? { number: Number(named[3]) } : {}) } : null
}

export function githubCapabilities(): ConnectorSourceCapabilities {
  const yes = { status: 'yes' as const, actor: 'bot' as const }
  return {
    source: 'github',
    verbs: { reply: yes, find: yes, read: yes, post: yes, react: yes }
  }
}

/** Each installation the bot is in, with its repositories as places. */
export async function githubPlaces(
  config: GitHubAppConfig,
  caller: ConnectorCaller,
  botId: string
): Promise<ConnectorWorkspaceView[]> {
  const bot = await callerBot(caller, botId)
  const views: ConnectorWorkspaceView[] = []
  for (const installationId of bot ? botInstallations(bot) : []) {
    const installation = await readInstallation(installationId)
    if (!installation) {
      continue
    }
    const repositories = await installationRepositories(config, installation).catch(() => [])
    views.push({
      source: 'github',
      ref: `github:${installationId}:${CONNECTOR_WORKSPACE_CONTAINER}`,
      label: installation.accountLogin,
      places: (repositories ?? []).map((repo) => ({
        ref: repoPlaceRef({ installationId, repoId: String(repo.id), fullName: repo.full_name }),
        label: repo.full_name,
        exact: true as const
      }))
    })
  }
  return views
}

// GitHub's reactions, by the names people and Slack use.
const REACTIONS: Record<string, string> = {
  '+1': '+1',
  thumbsup: '+1',
  '-1': '-1',
  thumbsdown: '-1',
  laugh: 'laugh',
  laughing: 'laugh',
  confused: 'confused',
  heart: 'heart',
  hooray: 'hooray',
  tada: 'hooray',
  rocket: 'rocket',
  eyes: 'eyes'
}

const MESSAGE_KINDS: Record<string, GitHubMessageKind> = {
  ic: 'issue_comment',
  rc: 'review_comment',
  rv: 'review',
  is: 'issue'
}

type IssueAnswer = {
  number: number
  title: string
  body: string | null
  html_url: string
  state: string
  user: { login: string }
  labels: { name: string }[]
  assignee: { login: string } | null
  created_at: string
  pull_request?: unknown
}
type CommentAnswer = {
  id: number
  body: string | null
  html_url: string
  user: { login: string }
  created_at: string
}

export async function actOnGitHub(
  config: GitHubAppConfig,
  caller: ConnectorCaller,
  request: ConnectorActionRequest
): Promise<ConnectorActionResponse> {
  const bot = await callerBot(caller, request.botId)
  if (!bot) {
    return refuse('unknown_bot', 'No bot by that id on this computer.')
  }
  if (botInstallations(bot).length === 0) {
    return refuse(
      'not_installed',
      `${bot.name} isn't on GitHub: its owner turns it on from its Connectors.`
    )
  }
  const target = request.ref ? await resolveTarget(config, bot, request.ref) : null
  if (request.verb === 'find') {
    if (!target) {
      return { ok: true, result: { matches: [] } }
    }
    const of = request.args.of
    if (of === 'project' || (of === 'subject' && target.number === undefined)) {
      return { ok: true, result: { matches: [] } }
    }
    const asSubject = target.number !== undefined && of !== 'place'
    return {
      ok: true,
      result: {
        matches: [
          asSubject
            ? {
                ref: subjectRef(target.repo, target.number!),
                label: `${target.repo.fullName}#${target.number}`,
                exact: true
              }
            : {
                ref: repoPlaceRef(target.repo),
                label: target.repo.fullName,
                exact: true,
                key: target.repo.fullName
              }
        ]
      }
    }
  }
  if (!target || target.number === undefined) {
    return refuse(
      'not_found',
      `Name an issue or pull request the Topo app reaches: owner/name#12, its link or its ref.`
    )
  }
  const token = await installationToken(config, target.repo.installationId)
  const issuePath = `/repos/${target.repo.fullName}/issues/${target.number}`
  const label = `${target.repo.fullName}#${target.number}`
  switch (request.verb) {
    case 'read': {
      const issue = await githubRequest<IssueAnswer>(config, token, 'GET', issuePath)
      if (!issue.ok) {
        return refuse('not_found', `GitHub has no ${label} the Topo app can read.`)
      }
      const limit = request.args.limit ?? 20
      const comments = await githubRequest<CommentAnswer[]>(
        config,
        token,
        'GET',
        `${issuePath}/comments?per_page=${limit}&page=1`
      )
      const subject = subjectRef(target.repo, target.number)
      const opening = {
        ref: `${subject}:is`,
        label: `${issue.json.user.login}: ${issue.json.title}`.slice(0, 200),
        author: issue.json.user.login,
        text: `${issue.json.title}\n\n${issue.json.body ?? ''}`,
        at: Date.parse(issue.json.created_at) || 0,
        url: issue.json.html_url
      }
      const messages = (comments.ok ? comments.json : []).map((comment) => ({
        ref: `${subject}:ic${comment.id}`,
        label: `${comment.user.login}: ${(comment.body ?? '').slice(0, 120)}`.slice(0, 200),
        author: comment.user.login,
        text: comment.body ?? '',
        at: Date.parse(comment.created_at) || 0,
        url: comment.html_url
      }))
      return {
        ok: true,
        result: {
          target: { ref: subject, label },
          messages: [opening, ...messages],
          facts: {
            url: issue.json.html_url,
            state: { name: issue.json.state, type: issue.json.state },
            ...(issue.json.labels.length > 0
              ? { labels: issue.json.labels.map((entry) => entry.name) }
              : {}),
            ...(issue.json.assignee ? { assignee: issue.json.assignee.login } : {})
          }
        }
      }
    }
    case 'post': {
      const text = request.args.text
      if (!text) {
        return refuse('invalid_request', 'post needs the text to post.')
      }
      const key = request.args.postId ? `post:${request.args.postId}` : null
      const earlier = key ? await githubPostedBefore(caller.userId, key) : null
      const subject = subjectRef(target.repo, target.number)
      const notices = mentionNotices(config, text)
      if (earlier) {
        return {
          ok: true,
          result: {
            target: { ref: `${subject}:ic${earlier}`, label },
            ...(notices ? { notices } : {})
          }
        }
      }
      const posted = await postIssueComment(
        config,
        target.repo,
        target.number,
        signedBody(text, bot.name)
      )
      if (key) {
        await rememberGitHubPost(caller.userId, key, posted.id)
      }
      return {
        ok: true,
        result: {
          target: { ref: `${subject}:ic${posted.id}`, label },
          ...(posted.url ? { url: posted.url } : {}),
          ...(notices ? { notices } : {})
        }
      }
    }
    case 'react': {
      const emoji = REACTIONS[(request.args.emoji ?? '').replace(/:/g, '').toLowerCase()]
      if (!emoji) {
        return refuse(
          'invalid_request',
          `GitHub takes only these reactions: ${Object.keys(REACTIONS).join(', ')}.`
        )
      }
      const slot = target.message ?? 'is'
      const kind = MESSAGE_KINDS[slot.slice(0, 2)] ?? 'issue'
      const reacted = await addReaction(
        config,
        target.repo,
        target.number,
        kind,
        slot.slice(2) || null,
        emoji
      )
      return reacted
        ? { ok: true, result: { target: { ref: request.ref!, label } } }
        : refuse('unsupported', 'GitHub takes no reaction on that.')
    }
    default:
      return refuse(
        'unsupported',
        `GitHub doesn't take ${request.verb} through Topo; use gh for it.`
      )
  }
}
