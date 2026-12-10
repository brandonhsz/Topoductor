// The connector routes several sources share (replies, actions, links, access requests, a bot's posts
// and avatar, and the host's events), each dispatched to its source's handler. A source adds its own
// entry to CONNECTOR_SOURCE_HANDLERS; the route files (connector-source-routes.ts) stay source-blind.
import type {
  ConnectorAccessRequest,
  ConnectorActionRequest,
  ConnectorActionResponse,
  ConnectorEvent,
  ConnectorLink,
  ConnectorPlaceSource,
  ConnectorReplyRequest,
  ConnectorReplyResponse,
  ConnectorSourceCapabilities,
  ConnectorWorkspaceView
} from '@topo-cloud/connector-contract'
import { githubSourceHandler } from '../github/github-source-handler'
import { linearSourceHandler } from '../linear/linear-source-handler'
import { slackSourceHandler } from '../slack/slack-source-handler'
import type { ConnectorCaller } from './connector-tokens'

export type ConnectorSourceHandler = {
  /** Off (its configuration missing), the source takes none of these routes and adds no feature. */
  enabled: (env?: NodeJS.ProcessEnv) => boolean
  /** The hello features this source serves (connector-cloud-features.ts decides what is listed). */
  features: readonly string[]
  /** POST /v1/connector/replies for this source's conversations. */
  reply?: (caller: ConnectorCaller, reply: ConnectorReplyRequest) => Promise<ConnectorReplyResponse>
  /** POST /v1/connector/actions on this source's refs, input or conversations; find on bare names. */
  act?: (
    caller: ConnectorCaller,
    request: ConnectorActionRequest
  ) => Promise<ConnectorActionResponse>
  /** Whether input that is no ref names something in this source (a link, a #name, an issue key). */
  ownsActionInput?: (raw: string) => boolean
  /** The bot's capabilities here, for the `capabilities` verb across sources. */
  capabilities?: (caller: ConnectorCaller, botId: string) => Promise<ConnectorSourceCapabilities[]>
  /** The workspaces the bot is in here, with their places, for the `places` verb across sources. */
  places?: (caller: ConnectorCaller, botId: string) => Promise<ConnectorWorkspaceView[]>
  /** GET and DELETE /v1/connector/links. */
  links?: {
    list: (caller: ConnectorCaller) => Promise<ConnectorLink[]>
    /** False when the caller has no such link. */
    unlink: (caller: ConnectorCaller, workspaceId: string, userId: string) => Promise<boolean>
  }
  /** /v1/connector/access-requests. */
  accessRequests?: {
    list: (
      caller: ConnectorCaller
    ) => Promise<{ requests: ConnectorAccessRequest[]; granted: ConnectorAccessRequest[] }>
    /** Null when the token isn't this source's. */
    redeem: (
      caller: ConnectorCaller,
      token: string,
      botIds: string[] | undefined
    ) => Promise<ConnectorAccessRequest | null>
    /** False when the request isn't this source's. */
    decide: (
      caller: ConnectorCaller,
      requestId: string,
      decision: 'granted' | 'declined'
    ) => Promise<boolean>
  }
  /** POST /v1/connector/bots/:botId/posts, for a body this source claims. */
  botPost?: {
    claims: (body: unknown) => boolean
    post: (caller: ConnectorCaller, botId: string, body: unknown) => Promise<unknown>
  }
  /** PUT /v1/connector/bots/:botId/avatar: every source that shows the bot's picture. */
  botAvatar?: (caller: ConnectorCaller, botId: string, body: unknown) => Promise<void>
  /** A host's readable events (POST /v1/connector/events), after they are kept. */
  events?: (caller: ConnectorCaller, events: ConnectorEvent[]) => Promise<void>
}

export const CONNECTOR_SOURCE_HANDLERS: Partial<
  Record<ConnectorPlaceSource, ConnectorSourceHandler>
> = {
  github: githubSourceHandler,
  slack: slackSourceHandler,
  linear: linearSourceHandler
}

export function connectorSourceHandler(source: string): ConnectorSourceHandler | null {
  const handler = CONNECTOR_SOURCE_HANDLERS[source as ConnectorPlaceSource]
  return handler?.enabled() ? handler : null
}

/** The configured sources' handlers, by source. */
export function enabledSourceHandlers(
  env: NodeJS.ProcessEnv = process.env
): [ConnectorPlaceSource, ConnectorSourceHandler][] {
  return (
    Object.entries(CONNECTOR_SOURCE_HANDLERS) as [ConnectorPlaceSource, ConnectorSourceHandler][]
  ).filter(([, handler]) => handler.enabled(env))
}

/** Hands a host's events to each source's handler; one source's failure never refuses the batch. */
export async function dispatchConnectorEvents(
  caller: ConnectorCaller,
  events: ConnectorEvent[]
): Promise<void> {
  for (const [source, handler] of enabledSourceHandlers()) {
    try {
      await handler.events?.(caller, events)
    } catch (error) {
      console.error(`[connector] ${source} event handler failed`, error)
    }
  }
}
