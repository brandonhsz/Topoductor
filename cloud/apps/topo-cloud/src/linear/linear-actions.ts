// The shared verbs a bot takes in Linear (action-messages.ts): what it can do there, its workspaces
// and teams, reading an issue, commenting on one, and finding issues, teams and projects.
import {
  formatConnectorRef,
  parseConnectorRef,
  workspaceRef,
  type ConnectorActionRequest,
  type ConnectorActionResponse,
  type ConnectorActionResult,
  type ConnectorBot,
  type ConnectorRefView
} from '@topo-cloud/connector-contract'
import type { ConnectorCaller } from '../connector/connector-tokens'
import { HttpError } from '../http/json-endpoint'
import { LinearAuthError, linearGraphql } from './linear-api'
import { requireAccountBot } from './linear-bots'
import type { LinearConfig } from './linear-config'
import { postLinearComment } from './linear-posts'
import { linearAppToken, readLinearWorkspace } from './linear-workspaces'

const ISSUE_KEY = /^[A-Za-z0-9]{1,16}-[0-9]{1,9}$/
const ISSUE_LINK = /^https:\/\/linear\.app\/([^/]+)\/issue\/([A-Za-z0-9]{1,16}-[0-9]{1,9})(?:[/?#]|$)/
// Linear's containers that aren't issues.
const NOT_ISSUES = new Set(['team', 'project', 'workspace', 'user'])
const MAX_FOUND = 10

/** A Linear ref, issue key or issue link: what this source acts on. */
export function isLinearRef(ref: string): boolean {
  const trimmed = ref.trim()
  return (
    parseConnectorRef(trimmed)?.source === 'linear' || ISSUE_KEY.test(trimmed) || ISSUE_LINK.test(trimmed)
  )
}

const refuse = (refusal: string, message: string): ConnectorActionResponse => ({
  ok: false,
  refusal,
  message
})

type BotWorkspace = { workspaceId: string; name: string; urlKey: string; token: string }

async function botWorkspaces(config: LinearConfig, bot: ConnectorBot): Promise<BotWorkspace[]> {
  const rows = (bot.sharedAppWorkspaces ?? []).filter((row) => row.source === 'linear')
  const found: BotWorkspace[] = []
  for (const row of rows) {
    const [workspace, token] = await Promise.all([
      readLinearWorkspace(row.workspaceId),
      linearAppToken(config, row.workspaceId)
    ])
    if (workspace && token) {
      found.push({ workspaceId: row.workspaceId, name: workspace.name, urlKey: workspace.urlKey, token })
    }
  }
  return found
}

type IssueFacts = {
  id: string
  identifier: string
  title: string
  description: string | null
  url: string
  createdAt: string
  priorityLabel: string
  estimate: number | null
  dueDate: string | null
  state: { name: string; type: string } | null
  team: { key: string; name: string } | null
  assignee: { name: string } | null
  delegate: { name: string } | null
  creator: { name: string } | null
  project: { name: string } | null
  cycle: { name: string | null; number: number } | null
  labels: { nodes: { name: string }[]; pageInfo: { hasNextPage: boolean } }
  parent: { id: string; identifier: string; title: string } | null
  children: { nodes: { id: string; identifier: string; title: string }[]; pageInfo: { hasNextPage: boolean } }
  comments: { nodes: { id: string; body: string; createdAt: string; url: string; user: { name: string } | null }[] }
}

const READ_ISSUE = `query TopoReadIssue($id: String!, $comments: Int) {
  issue(id: $id) {
    id identifier title description url createdAt priorityLabel estimate dueDate
    state { name type } team { key name } assignee { name } delegate { name } creator { name }
    project { name } cycle { name number }
    labels(first: 20) { nodes { name } pageInfo { hasNextPage } }
    parent { id identifier title }
    children(first: 20) { nodes { id identifier title } pageInfo { hasNextPage } }
    comments(first: $comments) { nodes { id body createdAt url user { name } } }
  }
}`

/** The issue a ref names, in the first of the bot's workspaces that has it. */
async function findIssue(
  workspaces: BotWorkspace[],
  ref: string,
  comments = 0
): Promise<{ workspace: BotWorkspace; issue: IssueFacts } | null> {
  const trimmed = ref.trim()
  const parsed = parseConnectorRef(trimmed)
  const link = ISSUE_LINK.exec(trimmed)
  const id =
    parsed?.source === 'linear' && !NOT_ISSUES.has(parsed.containerId) ? parsed.containerId : (link?.[2] ?? trimmed)
  const candidates = workspaces.filter(
    (workspace) =>
      (parsed?.source !== 'linear' || parsed.workspaceId === workspace.workspaceId) &&
      (!link || link[1] === workspace.urlKey)
  )
  for (const workspace of candidates) {
    try {
      const answer = await linearGraphql<{ issue: IssueFacts | null }>(workspace.token, READ_ISSUE, {
        id,
        comments
      })
      if (answer.issue) {
        return { workspace, issue: answer.issue }
      }
    } catch (error) {
      // Linear answers an unknown issue with an error: try the next workspace.
      if (!(error instanceof HttpError) || error.code !== 'linear_unavailable') {
        throw error
      }
    }
  }
  return null
}

const issueRef = (workspaceId: string, issueId: string) =>
  formatConnectorRef({ source: 'linear', workspaceId, containerId: issueId })

const issueView = (workspaceId: string, issue: { id: string; identifier: string; title: string }): ConnectorRefView => ({
  ref: issueRef(workspaceId, issue.id),
  label: `${issue.identifier} ${issue.title}`.slice(0, 200),
  key: issue.identifier
})

function readResult(workspaceId: string, issue: IssueFacts): ConnectorActionResult {
  const messages = [
    {
      ...issueView(workspaceId, issue),
      author: issue.creator?.name ?? '',
      text: issue.description ?? '',
      at: Date.parse(issue.createdAt) || 0,
      ...(URL.canParse(issue.url) ? { url: issue.url } : {})
    },
    ...issue.comments.nodes.map((comment) => ({
      ref: formatConnectorRef({
        source: 'linear',
        workspaceId,
        containerId: issue.id,
        threadId: comment.id
      }),
      label: `${issue.identifier} comment`,
      author: comment.user?.name ?? '',
      text: comment.body,
      at: Date.parse(comment.createdAt) || 0,
      ...(URL.canParse(comment.url) ? { url: comment.url } : {})
    }))
  ]
  return {
    target: issueView(workspaceId, issue),
    messages,
    facts: {
      url: issue.url,
      ...(issue.state ? { state: issue.state } : {}),
      ...(issue.team ? { team: `${issue.team.key} ${issue.team.name}` } : {}),
      priority: issue.priorityLabel,
      ...(issue.assignee ? { assignee: issue.assignee.name } : {}),
      ...(issue.delegate ? { delegate: issue.delegate.name } : {}),
      ...(issue.labels.nodes.length > 0 ? { labels: issue.labels.nodes.map((label) => label.name) } : {}),
      ...(issue.labels.pageInfo.hasNextPage ? { moreLabels: true as const } : {}),
      ...(issue.project ? { project: issue.project.name } : {}),
      ...(issue.cycle ? { cycle: issue.cycle.name ?? `Cycle ${issue.cycle.number}` } : {}),
      ...(issue.estimate === null ? {} : { estimate: issue.estimate }),
      ...(issue.dueDate ? { due: issue.dueDate } : {}),
      ...(issue.parent ? { parent: issueView(workspaceId, issue.parent) } : {}),
      ...(issue.children.nodes.length > 0
        ? { children: issue.children.nodes.map((child) => issueView(workspaceId, child)) }
        : {}),
      ...(issue.children.pageInfo.hasNextPage ? { moreChildren: true as const } : {})
    }
  }
}

const YES = { status: 'yes' as const, actor: 'bot' as const }

function capabilities(workspaces: BotWorkspace[]): ConnectorActionResult {
  const off = { status: 'no' as const, actor: 'bot' as const, reason: 'Turn the bot on in a Linear workspace where Topo is installed.' }
  const verb = workspaces.length > 0 ? YES : off
  return {
    sources: [
      {
        source: 'linear',
        ...(workspaces[0]
          ? { workspace: { ref: formatConnectorRef(workspaceRef('linear', workspaces[0].workspaceId)), label: workspaces[0].name } }
          : {}),
        verbs: { reply: verb, read: verb, post: verb, find: verb }
      }
    ]
  }
}

const TEAMS = 'query TopoTeams { teams(first: 100) { nodes { id key name } } }'
type Team = { id: string; key: string; name: string }

const teamView = (workspaceId: string, team: Team): ConnectorRefView => ({
  ref: formatConnectorRef({ source: 'linear', workspaceId, containerId: 'team', threadId: team.id }),
  label: `${team.key} ${team.name}`,
  key: team.key
})

const projectView = (workspaceId: string, project: { id: string; name: string }): ConnectorRefView => ({
  ref: formatConnectorRef({ source: 'linear', workspaceId, containerId: 'project', threadId: project.id }),
  label: project.name
})

async function places(workspaces: BotWorkspace[]): Promise<ConnectorActionResult> {
  const views = []
  for (const workspace of workspaces) {
    const answer = await linearGraphql<{ teams: { nodes: Team[] } }>(workspace.token, TEAMS)
    views.push({
      source: 'linear' as const,
      ref: formatConnectorRef(workspaceRef('linear', workspace.workspaceId)),
      label: `${workspace.name} (linear.app/${workspace.urlKey})`,
      places: answer.teams.nodes.map((team) => teamView(workspace.workspaceId, team))
    })
  }
  return { workspaces: views }
}

// A Linear ref named as itself: the place, project or issue it names, labelled.
async function findRef(workspaces: BotWorkspace[], ref: string): Promise<ConnectorRefView | null> {
  const parsed = parseConnectorRef(ref)
  const workspace = workspaces.find((candidate) => candidate.workspaceId === parsed?.workspaceId)
  if (!parsed || !workspace) {
    return null
  }
  switch (parsed.containerId) {
    case 'workspace':
      return { ref: formatConnectorRef(workspaceRef('linear', workspace.workspaceId)), label: workspace.name }
    case 'team': {
      const answer = await linearGraphql<{ teams: { nodes: Team[] } }>(workspace.token, TEAMS)
      const team = answer.teams.nodes.find((candidate) => candidate.id === parsed.threadId)
      return team ? teamView(workspace.workspaceId, team) : null
    }
    case 'project': {
      const answer = await linearGraphql<{ project: { id: string; name: string } | null }>(
        workspace.token,
        'query TopoProject($id: String!) { project(id: $id) { id name } }',
        { id: parsed.threadId }
      ).catch(() => ({ project: null }))
      return answer.project ? projectView(workspace.workspaceId, answer.project) : null
    }
    default: {
      const found = await findIssue([workspace], ref)
      return found ? issueView(workspace.workspaceId, found.issue) : null
    }
  }
}

async function find(workspaces: BotWorkspace[], body: ConnectorActionRequest): Promise<ConnectorActionResponse> {
  const words = (body.args.search?.text ?? body.args.text ?? body.ref ?? '').trim()
  if (!words) {
    return refuse('invalid_args', 'Say what to find: an issue key, words from its title, a team or a project.')
  }
  if (parseConnectorRef(words)?.source === 'linear') {
    const found = await findRef(workspaces, words)
    return { ok: true, result: { matches: found ? [{ ...found, exact: true }] : [] } }
  }
  const folded = words.toLowerCase()
  const matches: ConnectorRefView[] = []
  for (const workspace of workspaces) {
    if (body.args.of === 'place') {
      const answer = await linearGraphql<{ teams: { nodes: Team[] } }>(workspace.token, TEAMS)
      for (const team of answer.teams.nodes) {
        const exact = team.key.toLowerCase() === folded || team.name.toLowerCase() === folded
        if (exact || team.name.toLowerCase().includes(folded)) {
          matches.push({ ...teamView(workspace.workspaceId, team), ...(exact ? { exact: true as const } : {}) })
        }
      }
      continue
    }
    if (body.args.of === 'project') {
      const answer = await linearGraphql<{ projects: { nodes: { id: string; name: string }[] } }>(
        workspace.token,
        'query TopoProjects($q: String!) { projects(first: 10, filter: { name: { containsIgnoreCase: $q } }) { nodes { id name } } }',
        { q: words }
      )
      for (const project of answer.projects.nodes) {
        matches.push({
          ...projectView(workspace.workspaceId, project),
          ...(project.name.toLowerCase() === folded ? { exact: true as const } : {})
        })
      }
      continue
    }
    if (ISSUE_KEY.test(words) || ISSUE_LINK.test(words)) {
      const found = await findIssue([workspace], words)
      if (found) {
        matches.push({ ...issueView(workspace.workspaceId, found.issue), exact: true })
      }
      continue
    }
    const answer = await linearGraphql<{
      searchIssues: { nodes: { id: string; identifier: string; title: string }[] }
    }>(
      workspace.token,
      'query TopoSearch($q: String!, $first: Int) { searchIssues(term: $q, first: $first) { nodes { id identifier title } } }',
      { q: words, first: body.args.limit ?? MAX_FOUND }
    )
    matches.push(...answer.searchIssues.nodes.map((issue) => issueView(workspace.workspaceId, issue)))
  }
  return { ok: true, result: { matches: matches.slice(0, body.args.limit ?? MAX_FOUND) } }
}

/** POST /v1/connector/actions for a Linear ref, or Linear's capabilities and places. */
export async function linearAct(
  config: LinearConfig,
  caller: ConnectorCaller,
  body: ConnectorActionRequest
): Promise<ConnectorActionResponse> {
  const { bot } = await requireAccountBot(caller.userId, body.botId)
  try {
    return await actOn(config, caller, bot, body)
  } catch (error) {
    if (error instanceof LinearAuthError) {
      return refuse('not_installed', 'Linear refused Topo’s install in this workspace; reinstall Topo there.')
    }
    throw error
  }
}

async function actOn(
  config: LinearConfig,
  caller: ConnectorCaller,
  bot: ConnectorBot,
  body: ConnectorActionRequest
): Promise<ConnectorActionResponse> {
  const workspaces = await botWorkspaces(config, bot)
  switch (body.verb) {
    case 'capabilities':
      return { ok: true, result: capabilities(workspaces) }
    case 'places':
      return { ok: true, result: await places(workspaces) }
    case 'find':
      return find(workspaces, body)
    case 'read':
    case 'post': {
      if (!body.ref) {
        return refuse('invalid_args', 'Name the issue: its key (ENG-123), its link, or its ref.')
      }
      if (body.verb === 'post' && (body.args.title || !body.args.text)) {
        return body.args.title
          ? refuse('unsupported', 'Topo Cloud doesn’t create Linear issues yet.')
          : refuse('invalid_args', 'Say what to post.')
      }
      const found = await findIssue(workspaces, body.ref, body.verb === 'read' ? (body.args.limit ?? 50) : 0)
      if (!found) {
        return refuse(
          'not_found',
          `No issue "${body.ref}" in the Linear workspaces ${bot.name} is turned on in.`
        )
      }
      if (body.verb === 'read') {
        return { ok: true, result: readResult(found.workspace.workspaceId, found.issue) }
      }
      const posted = await postLinearComment(config, {
        userId: caller.userId,
        postKey: `post:${bot.id}:${body.args.postId ?? `${found.issue.id}:${body.args.text}`}`,
        workspaceId: found.workspace.workspaceId,
        issueId: found.issue.id,
        body: body.args.text!,
        botName: bot.name
      })
      return {
        ok: true,
        result: {
          target: issueView(found.workspace.workspaceId, found.issue),
          ...(posted.url && URL.canParse(posted.url) ? { url: posted.url } : {})
        }
      }
    }
    default:
      return refuse('unsupported', `Linear doesn’t take ${body.verb} from Topo Cloud yet.`)
  }
}

/** POST /v1/connector/bots/:id/linear/comments: the bot comments on an issue by its key. */
export async function postBotLinearComment(
  config: LinearConfig,
  caller: ConnectorCaller,
  botId: string,
  input: { postId: string; issue: string; text: string }
): Promise<void> {
  const { bot } = await requireAccountBot(caller.userId, botId)
  const found = await findIssue(await botWorkspaces(config, bot), input.issue).catch((error: unknown) => {
    throw error instanceof LinearAuthError ? new HttpError(409, 'not_installed') : error
  })
  if (!found) {
    throw new HttpError(404, 'issue_not_found')
  }
  await postLinearComment(config, {
    userId: caller.userId,
    postKey: `post:${bot.id}:${input.postId}`,
    workspaceId: found.workspace.workspaceId,
    issueId: found.issue.id,
    body: input.text,
    botName: bot.name
  })
}
