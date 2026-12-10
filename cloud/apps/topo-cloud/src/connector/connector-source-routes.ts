// The routes every source shares, each request handed to its source's handler
// (connector-source-handlers.ts): POST /v1/connector/replies, POST /v1/connector/actions, and
// GET /v1/connector/links with DELETE …/<source>/<workspace id>/<user id>.
import {
  CONNECTOR_LIMITS,
  ConnectorActionRequestSchema,
  ConnectorReplyRequestSchema,
  parseConnectorRef,
  type ConnectorActionResponse,
  type ConnectorPlaceSource
} from '@topo-cloud/connector-contract'
import { HttpError, noContent, readJsonBody } from '../http/json-endpoint'
import { readHostBots } from './connector-hosts'
import { connectorSourceHandlers, type ConnectorSourceHandler } from './connector-source-handlers'
import { requireConnectorCaller, type ConnectorCaller } from './connector-tokens'

/** POST /v1/connector/replies: the run's words, posted where its conversation is. */
export async function postConnectorReply(request: Request) {
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(
    request,
    ConnectorReplyRequestSchema,
    CONNECTOR_LIMITS.maxRequestBytes
  )
  const handler = connectorSourceHandlers()[body.conversation.source as ConnectorPlaceSource]
  if (!handler?.reply) {
    throw new HttpError(404, 'not_this_hosts_thread')
  }
  return handler.reply(caller, body)
}

function handlerFor(
  handlers: Partial<Record<ConnectorPlaceSource, ConnectorSourceHandler>>,
  ref: string | undefined,
  conversationSource: string | undefined
): ConnectorSourceHandler | null {
  if (ref) {
    const parsed = parseConnectorRef(ref)
    if (parsed) {
      return handlers[parsed.source] ?? null
    }
    const claimed = Object.values(handlers).find((handler) => handler.claimsInput?.(ref))
    if (claimed) {
      return claimed
    }
  }
  return conversationSource ? (handlers[conversationSource as ConnectorPlaceSource] ?? null) : null
}

async function requireCallerBot(caller: ConnectorCaller, botId: string) {
  const bots = await readHostBots(caller.userId, caller.machineId)
  if (!bots.some((bot) => bot.id === botId)) {
    throw new HttpError(404, 'unknown_bot')
  }
}

/** POST /v1/connector/actions: one shared verb as a bot, or what it can take and where. */
export async function postConnectorAction(request: Request): Promise<ConnectorActionResponse> {
  const caller = await requireConnectorCaller(request)
  const body = await readJsonBody(
    request,
    ConnectorActionRequestSchema,
    CONNECTOR_LIMITS.maxRequestBytes
  )
  const handlers = connectorSourceHandlers()
  if (body.verb === 'capabilities' || body.verb === 'places') {
    await requireCallerBot(caller, body.botId)
    const all = Object.values(handlers)
    if (body.verb === 'capabilities') {
      const sources = await Promise.all(
        all.map((handler) => handler.capabilities?.(caller, body.botId) ?? null)
      )
      return { ok: true, result: { sources: sources.flatMap((entry) => (entry ? [entry] : [])) } }
    }
    const workspaces = await Promise.all(
      all.map((handler) => handler.places?.(caller, body.botId) ?? [])
    )
    return { ok: true, result: { workspaces: workspaces.flat() } }
  }
  const handler = handlerFor(handlers, body.ref, body.conversation?.source)
  if (!handler?.act) {
    return {
      ok: false,
      refusal: 'unsupported',
      message: 'This Topo Cloud has no connected service that takes that.'
    }
  }
  return handler.act(caller, body)
}

/** GET /v1/connector/links: the account's linked people in every source, oldest first in each. */
export async function listConnectorLinks(request: Request) {
  const caller = await requireConnectorCaller(request)
  const lists = await Promise.all(
    Object.values(connectorSourceHandlers()).map((handler) => handler.links?.(caller.userId) ?? [])
  )
  return { links: lists.flat() }
}

/** DELETE /v1/connector/links/<source>/<workspace id>/<user id>: one of the account's own links. */
export async function deleteConnectorLink(
  request: Request,
  key: { source: string; workspaceId: string; userId: string }
): Promise<Response> {
  const caller = await requireConnectorCaller(request)
  const handler = connectorSourceHandlers()[key.source as ConnectorPlaceSource]
  const unlinked = await handler?.unlink?.(caller.userId, key.workspaceId, key.userId)
  if (!unlinked) {
    throw new HttpError(404, 'not_linked')
  }
  return noContent()
}
