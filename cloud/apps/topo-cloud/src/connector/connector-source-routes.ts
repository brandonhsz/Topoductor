// The routes every source shares, handed to the source they name (connector-source-handlers.ts).
import {
  CONNECTOR_LIMITS,
  CONNECTOR_LINK_SOURCES,
  ConnectorAccessRequestDecisionSchema,
  ConnectorAccessRequestRedeemSchema,
  ConnectorActionRequestSchema,
  ConnectorReplyRequestSchema,
  parseConnectorRef,
  type ConnectorAccessRequest,
  type ConnectorAccessRequestList,
  type ConnectorActionRequest,
  type ConnectorActionResponse,
  type ConnectorActionResult,
  type ConnectorLinksResponse,
  type ConnectorPlaceSource,
  type ConnectorReplyResponse
} from '@topo-cloud/connector-contract'
import { HttpError, noContent, readJsonBody } from '../http/json-endpoint'
import {
  CONNECTOR_SOURCE_HANDLERS,
  sourceHandlers,
  type ConnectorSourceHandler
} from './connector-source-handlers'
import { requireConnectorCaller, type ConnectorCaller } from './connector-tokens'

const handlerOf = (source: string): ConnectorSourceHandler | undefined =>
  CONNECTOR_SOURCE_HANDLERS[source as ConnectorPlaceSource]

/** POST /v1/connector/replies */
export async function postReply(request: Request): Promise<ConnectorReplyResponse> {
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(request, ConnectorReplyRequestSchema, CONNECTOR_LIMITS.maxRequestBytes)
  const reply = handlerOf(body.conversation.source)?.reply
  if (!reply) {
    throw new HttpError(404, 'not_this_hosts_thread')
  }
  return reply(caller, body)
}

const unsupported = (message: string): ConnectorActionResponse => ({
  ok: false,
  refusal: 'unsupported',
  message
})

/** POST /v1/connector/actions: a verb on a ref goes to its source; capabilities and places to all. */
export async function postAction(request: Request): Promise<ConnectorActionResponse> {
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(request, ConnectorActionRequestSchema, CONNECTOR_LIMITS.maxRequestBytes)
  if ((body.verb === 'capabilities' || body.verb === 'places') && body.ref === undefined) {
    const merged: ConnectorActionResult = {}
    for (const [source, handler] of sourceHandlers()) {
      // One source failing leaves the others' answers standing.
      const answer = await handler.act?.(caller, body).catch((error: unknown) => {
        console.warn(`[connector] ${source} ${body.verb} failed`, error)
        return null
      })
      if (answer?.ok) {
        const { sources, workspaces } = answer.result
        if (sources) {
          merged.sources = [...(merged.sources ?? []), ...sources]
        }
        if (workspaces) {
          merged.workspaces = [...(merged.workspaces ?? []), ...workspaces]
        }
      }
    }
    return {
      ok: true,
      result: body.verb === 'places' ? { workspaces: merged.workspaces ?? [] } : { sources: merged.sources ?? [] }
    }
  }
  const ref = body.ref
  const source =
    (ref && parseConnectorRef(ref)?.source) ??
    (ref && sourceHandlers().find(([, handler]) => handler.ownsRef?.(ref))?.[0]) ??
    body.conversation?.source
  if (!source && body.verb === 'find') {
    return findEverywhere(caller, body)
  }
  const act = source ? handlerOf(source)?.act : undefined
  return act ? act(caller, body) : unsupported('Topo Cloud can’t act on that here.')
}

// A bare name ("ENG", "Checkout") names no source: every source looks; the desktop keeps its own.
async function findEverywhere(
  caller: ConnectorCaller,
  body: ConnectorActionRequest
): Promise<ConnectorActionResponse> {
  const matches: NonNullable<ConnectorActionResult['matches']> = []
  for (const [source, handler] of sourceHandlers()) {
    const answer = await handler.act?.(caller, body).catch((error: unknown) => {
      console.warn(`[connector] ${source} find failed`, error)
      return null
    })
    if (answer?.ok) {
      matches.push(...(answer.result.matches ?? []))
    }
  }
  return { ok: true, result: { matches } }
}

/** GET /v1/connector/links */
export async function listLinks(request: Request): Promise<ConnectorLinksResponse> {
  const caller = await requireConnectorCaller(request)
  const links = []
  for (const [, handler] of sourceHandlers()) {
    links.push(...((await handler.links?.(caller)) ?? []))
  }
  return { links }
}

export type LinkParams = { params: Promise<{ source: string; workspaceId: string; userId: string }> }

/** DELETE /v1/connector/links/:source/:workspaceId/:userId → 204, or 404 not_linked. */
export async function deleteLink(request: Request, { params }: LinkParams): Promise<Response> {
  const caller = await requireConnectorCaller(request)
  const { source, workspaceId, userId } = await params
  const known = (CONNECTOR_LINK_SOURCES as readonly string[]).includes(source)
  const unlinked = known && (await handlerOf(source)?.unlink?.(caller, workspaceId, userId))
  if (!unlinked) {
    throw new HttpError(404, 'not_linked')
  }
  return noContent()
}

const newestFirst = (a: ConnectorAccessRequest, b: ConnectorAccessRequest) => b.createdAt - a.createdAt

/** GET /v1/connector/access-requests */
export async function listAccessRequests(request: Request): Promise<ConnectorAccessRequestList> {
  const caller = await requireConnectorCaller(request)
  const requests: ConnectorAccessRequest[] = []
  const granted: ConnectorAccessRequest[] = []
  for (const [, handler] of sourceHandlers()) {
    const listed = await handler.accessRequests?.list(caller)
    requests.push(...(listed?.requests ?? []))
    granted.push(...(listed?.granted ?? []))
  }
  return { requests: requests.sort(newestFirst), ...(granted.length > 0 ? { granted } : {}) }
}

/** POST /v1/connector/access-requests/redeem */
export async function redeemAccessRequest(request: Request): Promise<ConnectorAccessRequest> {
  const caller = await requireConnectorCaller(request)
  const { token, botIds } = await readJsonBody(request, ConnectorAccessRequestRedeemSchema)
  for (const [, handler] of sourceHandlers()) {
    const redeemed = await handler.accessRequests?.redeem(caller, token, botIds)
    if (redeemed) {
      return redeemed
    }
  }
  throw new HttpError(404, 'not_found')
}

export type AccessRequestParams = { params: Promise<{ requestId: string }> }

/** POST /v1/connector/access-requests/:requestId/decision → 204. */
export async function decideAccessRequest(
  request: Request,
  { params }: AccessRequestParams
): Promise<Response> {
  const caller = await requireConnectorCaller(request)
  const { requestId } = await params
  const { decision } = await readJsonBody(request, ConnectorAccessRequestDecisionSchema)
  for (const [, handler] of sourceHandlers()) {
    if (await handler.accessRequests?.decide(caller, requestId, decision)) {
      return noContent()
    }
  }
  throw new HttpError(404, 'not_found')
}
