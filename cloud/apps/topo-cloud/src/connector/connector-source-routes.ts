// The cross-source connector routes, each handed to the source its body or path names.
import {
  CONNECTOR_LIMITS,
  ConnectorAccessRequestDecisionSchema,
  ConnectorAccessRequestRedeemSchema,
  ConnectorActionRequestSchema,
  ConnectorReplyRequestSchema,
  parseConnectorRef,
  type ConnectorActionRequest,
  type ConnectorActionResponse,
  type ConnectorAccessRequest
} from '@topo-cloud/connector-contract'
import { z } from 'zod'
import { HttpError, noContent, readJsonBody } from '../http/json-endpoint'
import { hostsWithBot } from './connector-hosts'
import {
  CONNECTOR_SOURCE_HANDLERS,
  connectorSourceHandler,
  enabledSourceHandlers
} from './connector-source-handlers'
import { requireConnectorCaller } from './connector-tokens'

/** POST /v1/connector/replies → {status, messageId?}. */
export async function postReply(request: Request) {
  const caller = await requireConnectorCaller(request)
  const reply = await readJsonBody(
    request,
    ConnectorReplyRequestSchema,
    CONNECTOR_LIMITS.maxRequestBytes
  )
  const handler = connectorSourceHandler(reply.conversation.source)
  if (!handler?.reply) {
    throw new HttpError(409, 'not_this_hosts_thread')
  }
  return handler.reply(caller, reply)
}

function actionSource(request: ConnectorActionRequest): string | null {
  const ref = request.ref ? parseConnectorRef(request.ref) : null
  if (ref) {
    return ref.source
  }
  if (request.ref) {
    const owner = Object.entries(CONNECTOR_SOURCE_HANDLERS).find(([, handler]) =>
      handler?.ownsActionInput?.(request.ref ?? '')
    )
    if (owner) {
      return owner[0]
    }
  }
  return request.conversation?.source ?? null
}

/** POST /v1/connector/actions → {ok, result} or {ok: false, refusal, message}. */
export async function postAction(request: Request): Promise<ConnectorActionResponse> {
  const caller = await requireConnectorCaller(request)
  const action = await readJsonBody(
    request,
    ConnectorActionRequestSchema,
    CONNECTOR_LIMITS.maxRequestBytes
  )
  if (!(await hostsWithBot(caller.userId, action.botId)).includes(caller.machineId)) {
    return { ok: false, refusal: 'unknown_bot', message: 'This computer does not host that bot.' }
  }
  if (action.verb === 'capabilities') {
    const sources = []
    for (const handler of enabledSourceHandlers()) {
      sources.push(...((await handler.capabilities?.(caller, action.botId)) ?? []))
    }
    return { ok: true, result: { sources } }
  }
  const source = actionSource(action)
  const handler = source ? connectorSourceHandler(source) : null
  if (!handler?.act) {
    return {
      ok: false,
      refusal: 'unsupported',
      message: source
        ? `This Topo Cloud does not act in ${source}.`
        : 'Name a place by its ref or link.'
    }
  }
  return handler.act(caller, action)
}

/** GET /v1/connector/links: every source's linked people. */
export async function listLinks(request: Request) {
  const caller = await requireConnectorCaller(request)
  const links = []
  for (const handler of enabledSourceHandlers()) {
    links.push(...((await handler.links?.list(caller)) ?? []))
  }
  return { links }
}

export type LinkParams = {
  params: Promise<{ source: string; workspaceId: string; userId: string }>
}

/** DELETE /v1/connector/links/:source/:workspaceId/:userId → 204 or 404 not_linked. */
export async function deleteLink(request: Request, context: LinkParams) {
  const caller = await requireConnectorCaller(request)
  const { source, workspaceId, userId } = await context.params
  const unlinked = await connectorSourceHandler(source)?.links?.unlink(caller, workspaceId, userId)
  if (!unlinked) {
    throw new HttpError(404, 'not_linked')
  }
  return noContent()
}

/** GET /v1/connector/access-requests: pending requests newest first, and recent grants. */
export async function listAccessRequests(request: Request) {
  const caller = await requireConnectorCaller(request)
  const requests: ConnectorAccessRequest[] = []
  const granted: ConnectorAccessRequest[] = []
  for (const handler of enabledSourceHandlers()) {
    const listed = await handler.accessRequests?.list(caller)
    requests.push(...(listed?.requests ?? []))
    granted.push(...(listed?.granted ?? []))
  }
  requests.sort((a, b) => b.createdAt - a.createdAt)
  return { requests, ...(granted.length > 0 ? { granted } : {}) }
}

/** POST /v1/connector/access-requests/redeem → the request its link names. */
export async function redeemAccessRequest(request: Request) {
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(
    request,
    ConnectorAccessRequestRedeemSchema,
    CONNECTOR_LIMITS.maxRequestBytes
  )
  for (const handler of enabledSourceHandlers()) {
    const found = await handler.accessRequests?.redeem(caller, body.token, body.botIds)
    if (found) {
      return found
    }
  }
  throw new HttpError(409, 'expired')
}

export type AccessRequestParams = { params: Promise<{ requestId: string }> }

/** POST /v1/connector/access-requests/:requestId/decision → 204. */
export async function decideAccessRequest(request: Request, context: AccessRequestParams) {
  const caller = await requireConnectorCaller(request)
  const { requestId } = await context.params
  const body = await readJsonBody(request, ConnectorAccessRequestDecisionSchema)
  for (const handler of enabledSourceHandlers()) {
    if (await handler.accessRequests?.decide(caller, requestId, body.decision)) {
      return noContent()
    }
  }
  throw new HttpError(404, 'not_found')
}

export type BotRouteParams = { params: Promise<{ botId: string }> }

const AnyBody = z.unknown()

/** POST /v1/connector/bots/:botId/posts: the source whose post this body is. */
export async function postBotMessage(request: Request, context: BotRouteParams) {
  const caller = await requireConnectorCaller(request)
  const { botId } = await context.params
  const body = await readJsonBody(request, AnyBody, CONNECTOR_LIMITS.maxRequestBytes)
  const handler = enabledSourceHandlers().find((entry) => entry.botPost?.claims(body))
  if (!handler?.botPost) {
    throw new HttpError(400, 'invalid_request')
  }
  return handler.botPost.post(caller, botId, body)
}

/** PUT /v1/connector/bots/:botId/avatar → 204: every source that shows the bot's picture follows it. */
export async function putBotAvatar(request: Request, context: BotRouteParams) {
  const caller = await requireConnectorCaller(request)
  const { botId } = await context.params
  const body = await readJsonBody(request, AnyBody, 4 * 1024 * 1024)
  if (!(await hostsWithBot(caller.userId, botId)).includes(caller.machineId)) {
    throw new HttpError(404, 'unknown_bot')
  }
  for (const handler of enabledSourceHandlers()) {
    await handler.botAvatar?.(caller, botId, body)
  }
  return noContent()
}
