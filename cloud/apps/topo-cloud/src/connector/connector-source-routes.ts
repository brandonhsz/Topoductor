// The routes every source shares, each request handed to the source its body or path names
// (connector-source-handlers.ts).
import {
  CONNECTOR_LIMITS,
  ConnectorAccessRequestDecisionSchema,
  ConnectorAccessRequestRedeemSchema,
  ConnectorActionRequestSchema,
  ConnectorReplyRequestSchema,
  parseConnectorRef,
  type ConnectorAccessRequest,
  type ConnectorActionRequest,
  type ConnectorActionResponse,
  type ConnectorLink,
  type ConnectorSourceCapabilities,
  type ConnectorWorkspaceView
} from '@topo-cloud/connector-contract'
import { z } from 'zod'
import { HttpError, noContent, readJsonBody } from '../http/json-endpoint'
import { hostsWithBot } from './connector-hosts'
import {
  CONNECTOR_SOURCE_HANDLERS,
  connectorSourceHandler,
  enabledSourceHandlers
} from './connector-source-handlers'
import { requireConnectorCaller, type ConnectorCaller } from './connector-tokens'

/** POST /v1/connector/replies → {status, messageId?}; 404 not_this_hosts_thread for no such source. */
export async function postReply(request: Request) {
  const caller = await requireConnectorCaller(request)
  const reply = await readJsonBody(
    request,
    ConnectorReplyRequestSchema,
    CONNECTOR_LIMITS.maxRequestBytes
  )
  const handler = connectorSourceHandler(reply.conversation.source)
  if (!handler?.reply) {
    throw new HttpError(404, 'not_this_hosts_thread')
  }
  return handler.reply(caller, reply)
}

// The source a ref names, the one that claims input that is no ref, else the conversation's.
function actionSource(request: ConnectorActionRequest): string | null {
  const ref = request.ref ? parseConnectorRef(request.ref) : null
  if (ref) {
    return ref.source
  }
  // Every source's, on or off: a switched-off source's link is refused as that source's, not looked up.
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

// One source failing leaves the others' answers standing.
async function eachSource<T>(
  verb: string,
  ask: (handler: ReturnType<typeof enabledSourceHandlers>[number][1]) => Promise<T[]> | undefined
): Promise<T[]> {
  const answers: T[] = []
  for (const [source, handler] of enabledSourceHandlers()) {
    try {
      answers.push(...((await ask(handler)) ?? []))
    } catch (error) {
      console.warn(`[connector] ${source} ${verb} failed`, error)
    }
  }
  return answers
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
  if (action.verb === 'capabilities' && action.ref === undefined) {
    const sources = await eachSource<ConnectorSourceCapabilities>('capabilities', (handler) =>
      handler.capabilities?.(caller, action.botId)
    )
    return { ok: true, result: { sources } }
  }
  if (action.verb === 'places' && action.ref === undefined) {
    const workspaces = await eachSource<ConnectorWorkspaceView>('places', (handler) =>
      handler.places?.(caller, action.botId)
    )
    return { ok: true, result: { workspaces } }
  }
  const source = actionSource(action)
  if (!source && action.verb === 'find') {
    return findEverywhere(caller, action)
  }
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

// A bare name ("ENG", "general", "Checkout") names no source: every source looks, and the machine
// keeps the matches of the source it asked about. Refused only when every source refused, as the
// first one did.
async function findEverywhere(
  caller: ConnectorCaller,
  action: ConnectorActionRequest
): Promise<ConnectorActionResponse> {
  const answers = await eachSource<ConnectorActionResponse>('find', async (handler) =>
    handler.act ? [await handler.act(caller, action)] : []
  )
  const found = answers.flatMap((answer) => (answer.ok ? [answer.result.matches ?? []] : []))
  if (found.length === 0) {
    return (
      answers.find((answer) => !answer.ok) ?? {
        ok: false,
        refusal: 'unsupported',
        message: 'This Topo Cloud has no connected service that finds that.'
      }
    )
  }
  return { ok: true, result: { matches: found.flat() } }
}

/** GET /v1/connector/links: every source's linked people. */
export async function listLinks(request: Request): Promise<{ links: ConnectorLink[] }> {
  const caller = await requireConnectorCaller(request)
  const links: ConnectorLink[] = []
  for (const [, handler] of enabledSourceHandlers()) {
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
  for (const [, handler] of enabledSourceHandlers()) {
    const listed = await handler.accessRequests?.list(caller)
    requests.push(...(listed?.requests ?? []))
    granted.push(...(listed?.granted ?? []))
  }
  requests.sort((a, b) => b.createdAt - a.createdAt)
  return { requests, ...(granted.length > 0 ? { granted } : {}) }
}

/** POST /v1/connector/access-requests/redeem → the request its link names, or 409 expired. */
export async function redeemAccessRequest(request: Request) {
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(
    request,
    ConnectorAccessRequestRedeemSchema,
    CONNECTOR_LIMITS.maxRequestBytes
  )
  for (const [, handler] of enabledSourceHandlers()) {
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
  for (const [, handler] of enabledSourceHandlers()) {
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
  const handler = enabledSourceHandlers().find(([, entry]) => entry.botPost?.claims(body))?.[1]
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
  for (const [, handler] of enabledSourceHandlers()) {
    await handler.botAvatar?.(caller, botId, body)
  }
  return noContent()
}
