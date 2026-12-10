// What each source serves on the routes all sources share (replies, actions, links, access
// requests), keyed by source. The route files stay generic: they read the source and hand over.
import type {
  ConnectorAccessRequest,
  ConnectorActionRequest,
  ConnectorActionResponse,
  ConnectorLink,
  ConnectorPlaceSource,
  ConnectorReplyRequest,
  ConnectorReplyResponse
} from '@topo-cloud/connector-contract'
import { linearSourceHandler } from '../linear/linear-source-handler'
import type { ConnectorCaller } from './connector-tokens'

export type ConnectorSourceHandler = {
  /** A reply in one of this source's conversations. */
  reply?(caller: ConnectorCaller, body: ConnectorReplyRequest): Promise<ConnectorReplyResponse>
  /** Whether a ref or a person's input for one (a link, an issue key) names a place in this source. */
  ownsRef?(ref: string): boolean
  /** A verb on a ref of this source, or capabilities and places for this source alone. */
  act?(caller: ConnectorCaller, body: ConnectorActionRequest): Promise<ConnectorActionResponse>
  /** The account's linked people in this source. */
  links?(caller: ConnectorCaller): Promise<ConnectorLink[]>
  /** False when the account has no such link. */
  unlink?(caller: ConnectorCaller, workspaceId: string, userId: string): Promise<boolean>
  accessRequests?: {
    list(
      caller: ConnectorCaller
    ): Promise<{ requests: ConnectorAccessRequest[]; granted: ConnectorAccessRequest[] }>
    /** Null when the token isn't one of this source's requests. */
    redeem(
      caller: ConnectorCaller,
      token: string,
      botIds: string[] | undefined
    ): Promise<ConnectorAccessRequest | null>
    /** False when the request isn't one of this source's. */
    decide(
      caller: ConnectorCaller,
      requestId: string,
      decision: 'granted' | 'declined'
    ): Promise<boolean>
  }
}

export const CONNECTOR_SOURCE_HANDLERS: Partial<Record<ConnectorPlaceSource, ConnectorSourceHandler>> = {
  linear: linearSourceHandler
}

export function sourceHandlers(): [ConnectorPlaceSource, ConnectorSourceHandler][] {
  return Object.entries(CONNECTOR_SOURCE_HANDLERS) as [ConnectorPlaceSource, ConnectorSourceHandler][]
}
