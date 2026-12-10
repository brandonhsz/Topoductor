// Finding what a bot names in Linear: its teams (places), projects and issues.
import {
  formatConnectorRef,
  parseConnectorRef,
  workspaceRef,
  type ConnectorActionRequest,
  type ConnectorActionResponse,
  type ConnectorActionResult,
  type ConnectorRefView
} from '@topo-cloud/connector-contract'
import { linearGraphql } from './linear-api'
import { refuseLinearAction } from './linear-action-refusal'
import {
  ISSUE_KEY,
  ISSUE_LINK,
  findIssue,
  issueView,
  type BotWorkspace
} from './linear-issue-lookup'

const MAX_FOUND = 10

const TEAMS = 'query TopoTeams { teams(first: 100) { nodes { id key name } } }'
type Team = { id: string; key: string; name: string }

const teamView = (workspaceId: string, team: Team): ConnectorRefView => ({
  ref: formatConnectorRef({
    source: 'linear',
    workspaceId,
    containerId: 'team',
    threadId: team.id
  }),
  label: `${team.key} ${team.name}`,
  key: team.key
})

const projectView = (
  workspaceId: string,
  project: { id: string; name: string }
): ConnectorRefView => ({
  ref: formatConnectorRef({
    source: 'linear',
    workspaceId,
    containerId: 'project',
    threadId: project.id
  }),
  label: project.name
})

export async function places(workspaces: BotWorkspace[]): Promise<ConnectorActionResult> {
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
      return {
        ref: formatConnectorRef(workspaceRef('linear', workspace.workspaceId)),
        label: workspace.name
      }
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

export async function find(
  workspaces: BotWorkspace[],
  body: ConnectorActionRequest
): Promise<ConnectorActionResponse> {
  const words = (body.args.search?.text ?? body.args.text ?? body.ref ?? '').trim()
  if (!words) {
    return refuseLinearAction(
      'invalid_args',
      'Say what to find: an issue key, words from its title, a team or a project.'
    )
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
          matches.push({
            ...teamView(workspace.workspaceId, team),
            ...(exact ? { exact: true as const } : {})
          })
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
    matches.push(
      ...answer.searchIssues.nodes.map((issue) => issueView(workspace.workspaceId, issue))
    )
  }
  return { ok: true, result: { matches: matches.slice(0, body.args.limit ?? MAX_FOUND) } }
}
