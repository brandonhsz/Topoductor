// A bot's Linear workspaces and the issues it reads there: by ref, key or link.
import {
  formatConnectorRef,
  parseConnectorRef,
  type ConnectorActionResult,
  type ConnectorBot,
  type ConnectorRefView
} from '@topo-cloud/connector-contract'
import { HttpError } from '../http/json-endpoint'
import { linearGraphql } from './linear-api'
import type { LinearConfig } from './linear-config'
import { linearAppToken, readLinearWorkspace } from './linear-workspaces'

export const ISSUE_KEY = /^[A-Za-z0-9]{1,16}-[0-9]{1,9}$/
export const ISSUE_LINK =
  /^https:\/\/linear\.app\/([^/]+)\/issue\/([A-Za-z0-9]{1,16}-[0-9]{1,9})(?:[/?#]|$)/
// Linear's containers that aren't issues.
const NOT_ISSUES = new Set(['team', 'project', 'workspace', 'user'])

export type BotWorkspace = { workspaceId: string; name: string; urlKey: string; token: string }

export async function botWorkspaces(
  config: LinearConfig,
  bot: ConnectorBot
): Promise<BotWorkspace[]> {
  const rows = (bot.sharedAppWorkspaces ?? []).filter((row) => row.source === 'linear')
  const found: BotWorkspace[] = []
  for (const row of rows) {
    const [workspace, token] = await Promise.all([
      readLinearWorkspace(row.workspaceId),
      linearAppToken(config, row.workspaceId)
    ])
    if (workspace && token) {
      found.push({
        workspaceId: row.workspaceId,
        name: workspace.name,
        urlKey: workspace.urlKey,
        token
      })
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
  children: {
    nodes: { id: string; identifier: string; title: string }[]
    pageInfo: { hasNextPage: boolean }
  }
  comments: {
    nodes: {
      id: string
      body: string
      createdAt: string
      url: string
      user: { name: string } | null
    }[]
  }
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
export async function findIssue(
  workspaces: BotWorkspace[],
  ref: string,
  comments = 0
): Promise<{ workspace: BotWorkspace; issue: IssueFacts } | null> {
  const trimmed = ref.trim()
  const parsed = parseConnectorRef(trimmed)
  const link = ISSUE_LINK.exec(trimmed)
  const id =
    parsed?.source === 'linear' && !NOT_ISSUES.has(parsed.containerId)
      ? parsed.containerId
      : (link?.[2] ?? trimmed)
  const candidates = workspaces.filter(
    (workspace) =>
      (parsed?.source !== 'linear' || parsed.workspaceId === workspace.workspaceId) &&
      (!link || link[1] === workspace.urlKey)
  )
  for (const workspace of candidates) {
    try {
      const answer = await linearGraphql<{ issue: IssueFacts | null }>(
        workspace.token,
        READ_ISSUE,
        {
          id,
          comments
        }
      )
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

export const issueView = (
  workspaceId: string,
  issue: { id: string; identifier: string; title: string }
): ConnectorRefView => ({
  ref: issueRef(workspaceId, issue.id),
  label: `${issue.identifier} ${issue.title}`.slice(0, 200),
  key: issue.identifier
})

export function readResult(workspaceId: string, issue: IssueFacts): ConnectorActionResult {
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
      ...(issue.labels.nodes.length > 0
        ? { labels: issue.labels.nodes.map((label) => label.name) }
        : {}),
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
