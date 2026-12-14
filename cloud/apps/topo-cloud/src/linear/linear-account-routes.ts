// The account's Linear routes: its linked workspaces, unlinking one, finding people there for a
// bot's Who can ask, and the bot its requests go to by default.
import {
  ConnectorLinearDefaultBotRequestSchema,
  type ConnectorLinearMembersResponse,
  type ConnectorLinearState
} from '@topo-cloud/connector-contract'
import { requireConnectorCaller } from '../connector/connector-tokens'
import { HttpError, noContent, readJsonBody } from '../http/json-endpoint'
import { publicOrigin } from '../http/public-origin'
import { linearGraphql } from './linear-api'
import { requireAccountBot } from './linear-bots'
import type { LinearConfig } from './linear-config'
import {
  accountLinearLink,
  accountLinearLinks,
  setLinearDefaultBot,
  unlinkLinearUser
} from './linear-user-links'
import { readLinearWorkspace, withLinearAppToken } from './linear-workspaces'

export type WorkspaceParams = { params: Promise<{ workspaceId: string }> }

export const LINEAR_INSTALL_PATH = '/linear/install'
// Matching people one answer lists.
const MAX_MEMBERS = 50

/** GET /v1/connector/linear/state */
export async function linearState(request: Request): Promise<ConnectorLinearState> {
  const caller = await requireConnectorCaller(request)
  const links = await accountLinearLinks(caller.userId)
  const workspaces = await Promise.all(
    links.map(async (link) => {
      const workspace = await readLinearWorkspace(link.workspaceId)
      return {
        workspaceId: link.workspaceId,
        name: workspace?.name ?? '',
        urlKey: workspace?.urlKey ?? '',
        installed: workspace?.installed ?? false,
        userId: link.linearUserId,
        userName: link.name,
        defaultBotId: link.defaultBotId
      }
    })
  )
  return { installUrl: `${publicOrigin(request)}${LINEAR_INSTALL_PATH}`, workspaces }
}

/** DELETE /v1/connector/linear/workspaces/:id → 204, or 404 not_linked. */
export async function unlinkLinearWorkspace(
  request: Request,
  { params }: WorkspaceParams
): Promise<Response> {
  const caller = await requireConnectorCaller(request)
  if (!(await unlinkLinearUser(caller.userId, (await params).workspaceId))) {
    throw new HttpError(404, 'not_linked')
  }
  return noContent()
}

type UsersPage = {
  users: {
    nodes: {
      id: string
      name: string
      displayName: string
      avatarUrl: string | null
      guest: boolean
    }[]
    pageInfo: { hasNextPage: boolean }
  }
}

const FIND_MEMBERS = `query TopoMembers($filter: UserFilter, $first: Int) {
  users(filter: $filter, first: $first) {
    nodes { id name displayName avatarUrl guest }
    pageInfo { hasNextPage }
  }
}`

/** GET /v1/connector/linear/workspaces/:id/members?q= : active people (not apps) by name. */
export async function linearMembers(
  config: LinearConfig,
  request: Request,
  { params }: WorkspaceParams
): Promise<ConnectorLinearMembersResponse> {
  const caller = await requireConnectorCaller(request)
  const { workspaceId } = await params
  if (!(await accountLinearLink(caller.userId, workspaceId))) {
    throw new HttpError(404, 'not_linked')
  }
  const query = (new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 100)
  const byName = query
    ? {
        or: [
          { name: { containsIgnoreCase: query } },
          { displayName: { containsIgnoreCase: query } },
          { email: { containsIgnoreCase: query } }
        ]
      }
    : {}
  const page = await withLinearAppToken(config, workspaceId, (token) =>
    linearGraphql<UsersPage>(token, FIND_MEMBERS, {
      first: MAX_MEMBERS,
      filter: { active: { eq: true }, app: { eq: false }, ...byName }
    })
  )
  return {
    members: page.users.nodes.map((user) => ({
      id: user.id,
      // A guest is labelled so: the owner sees whom they let in.
      name: user.guest ? `${user.name} (guest)` : user.name,
      ...(user.displayName ? { handle: user.displayName } : {}),
      ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {})
    })),
    complete: !page.users.pageInfo.hasNextPage
  }
}

/** PUT /v1/connector/linear/workspaces/:id/default-bot → 204. */
export async function putLinearDefaultBot(
  request: Request,
  { params }: WorkspaceParams
): Promise<Response> {
  const caller = await requireConnectorCaller(request)
  const { workspaceId } = await params
  const { botId } = await readJsonBody(request, ConnectorLinearDefaultBotRequestSchema)
  if (botId !== null) {
    await requireAccountBot(caller.userId, botId)
  }
  if (!(await setLinearDefaultBot(caller.userId, workspaceId, botId))) {
    throw new HttpError(404, 'not_linked')
  }
  return noContent()
}
