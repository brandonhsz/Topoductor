// Each source's part of the routes every source shares: replies, actions and linked people. A source
// is listed only while it is configured; the routes (connector-source-routes.ts) stay source-blind.
import type {
  ConnectorActionRequest,
  ConnectorActionResponse,
  ConnectorLink,
  ConnectorPlaceSource,
  ConnectorReplyRequest,
  ConnectorReplyResponse,
  ConnectorSourceCapabilities,
  ConnectorWorkspaceView
} from '@topo-cloud/connector-contract'
import { githubSourceHandler } from '../github/github-source-handler'
import type { ConnectorCaller } from './connector-tokens'

export type ConnectorSourceHandler = {
  /** POST /v1/connector/replies on one of its conversations. */
  reply?: (caller: ConnectorCaller, body: ConnectorReplyRequest) => Promise<ConnectorReplyResponse>
  /** Whether input that isn't a ref (a name, a link) is this source's to resolve. */
  claimsInput?: (input: string) => boolean
  /** A verb on one of its refs, or on input it claims. */
  act?: (
    caller: ConnectorCaller,
    request: ConnectorActionRequest
  ) => Promise<ConnectorActionResponse>
  /** Its part of a capabilities answer, for that bot. */
  capabilities?: (
    caller: ConnectorCaller,
    botId: string
  ) => Promise<ConnectorSourceCapabilities | null>
  /** Its part of a places answer: the workspaces the bot is in there. */
  places?: (caller: ConnectorCaller, botId: string) => Promise<ConnectorWorkspaceView[]>
  /** The account's linked people there, oldest first. */
  links?: (userId: string) => Promise<ConnectorLink[]>
  /** Unlinks one of them; false when the account has no such link. */
  unlink?: (userId: string, workspaceId: string, linkUserId: string) => Promise<boolean>
}

/** The configured sources' handlers, by source. */
export function connectorSourceHandlers(): Partial<
  Record<ConnectorPlaceSource, ConnectorSourceHandler>
> {
  const github = githubSourceHandler()
  return {
    ...(github ? { github } : {})
  }
}
