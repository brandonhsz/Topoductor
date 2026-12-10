// The GraphQL operations Topo sends to Linear, answered from a FakeLinear's records.
import type { FakeLinear, FakeLinearIssue } from './fake-linear'

export type LinearViewerGrant = { kind: 'user' | 'app'; viewerId: string }

const issueOf = (linear: FakeLinear, id: string): FakeLinearIssue | undefined =>
  linear.issues.find((issue) => issue.id === id || issue.identifier === id)

export function answerLinearOperation(
  linear: FakeLinear,
  name: string,
  variables: Record<string, unknown>,
  grant: LinearViewerGrant
): unknown {
  switch (name) {
    case 'TopoWhoAmI': {
      const viewer =
        grant.kind === 'app'
          ? linear.appUser
          : linear.users.find((user) => user.id === grant.viewerId)!
      return {
        viewer: {
          id: viewer.id,
          name: viewer.name,
          displayName: viewer.displayName,
          email: viewer.email,
          active: viewer.active ?? true,
          admin: viewer.admin ?? false,
          guest: viewer.guest ?? false,
          app: viewer.app ?? false
        },
        organization: linear.org
      }
    }
    case 'TopoMembers': {
      const filter = variables.filter as { or?: { name?: { containsIgnoreCase: string } }[] }
      const q = filter.or?.[0]?.name?.containsIgnoreCase.toLowerCase() ?? ''
      const nodes = linear.users
        .filter((user) => !user.app && (user.active ?? true))
        .filter((user) => !q || user.name.toLowerCase().includes(q) || user.displayName.includes(q))
        .map((user) => ({
          id: user.id,
          name: user.name,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl ?? null,
          guest: user.guest ?? false
        }))
      return { users: { nodes, pageInfo: { hasNextPage: false } } }
    }
    case 'TopoComment': {
      const input = variables.input as {
        id: string
        issueId: string
        body: string
        createAsUser?: string
      }
      const comment = {
        ...input,
        url: `https://linear.app/${linear.org.urlKey}/comment/${input.id}`
      }
      linear.comments.push(comment)
      return { commentCreate: { success: true, comment: { id: comment.id, url: comment.url } } }
    }
    case 'TopoActivity': {
      const input = variables.input as {
        id: string
        agentSessionId: string
        content: { type: string; body: string }
      }
      linear.activities.push(input)
      return { agentActivityCreate: { success: true, agentActivity: { id: input.id } } }
    }
    case 'TopoIssueProject': {
      const issue = issueOf(linear, String(variables.id))
      return { issue: issue ? { project: issue.projectId ? { id: issue.projectId } : null } : null }
    }
    case 'TopoReadIssue': {
      const issue = issueOf(linear, String(variables.id))
      return {
        issue: issue && {
          id: issue.id,
          identifier: issue.identifier,
          title: issue.title,
          description: issue.description ?? null,
          url: issue.url,
          createdAt: '2026-12-01T10:00:00.000Z',
          priorityLabel: 'High',
          estimate: null,
          dueDate: null,
          state: { name: 'In Progress', type: 'started' },
          team: { key: issue.team.key, name: issue.team.name },
          assignee: null,
          delegate: null,
          creator: { name: 'Dana' },
          project: null,
          cycle: null,
          labels: { nodes: [{ name: 'bug' }], pageInfo: { hasNextPage: false } },
          parent: null,
          children: { nodes: [], pageInfo: { hasNextPage: false } },
          comments: {
            nodes: linear.comments
              .filter((comment) => comment.issueId === issue.id)
              .map((comment) => ({
                id: comment.id,
                body: comment.body,
                createdAt: '2026-12-01T11:00:00.000Z',
                url: comment.url,
                user: null
              }))
          }
        }
      }
    }
    case 'TopoTeams':
      return { teams: { nodes: [{ id: 'team-eng', key: 'ENG', name: 'Engineering' }] } }
    case 'TopoProject':
      return {
        project:
          variables.id === 'project-checkout' ? { id: 'project-checkout', name: 'Checkout' } : null
      }
    case 'TopoProjects':
      return { projects: { nodes: [{ id: 'project-checkout', name: 'Checkout' }] } }
    case 'TopoSearch':
      return {
        searchIssues: {
          nodes: linear.issues
            .filter((issue) =>
              issue.title.toLowerCase().includes(String(variables.q).toLowerCase())
            )
            .map(({ id, identifier, title }) => ({ id, identifier, title }))
        }
      }
    default:
      throw new Error(`the fake Linear doesn't answer ${name}`)
  }
}
