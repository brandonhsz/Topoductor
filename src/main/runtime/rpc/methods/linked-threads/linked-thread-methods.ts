import { randomUUID } from 'node:crypto'
import { defineMethod, defineStreamingMethod } from '../../core'
import {
  LinkedThreadReadParams,
  LinkedThreadSubscribeParams,
  LinkedThreadTerminalChatParams
} from '../../../../../shared/rpc-contract/linked-thread-params'
import type { LinkedThreadWorker } from '../../../../../shared/linked-threads/linked-thread-worker'
import { makePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import {
  assertLinkedThreadRelayable,
  relayLinkedThreadRead,
  relayLinkedThreadStream
} from '../../../linked-threads/linked-thread-relay'

/** Read-only views of threads on servers the viewer is not paired with, relayed through this host. */
export const LINKED_THREAD_METHODS = [
  defineStreamingMethod({
    name: 'linkedThread.subscribe',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: LinkedThreadSubscribeParams,
    handler: async (params, ctx, emit) => {
      assertLinkedThreadRelayable('stream', params.method)
      const origin = await ctx.runtime.resolveLinkedThreadOrigin(params.originEnvironmentId)
      // The connection's teardown also ends the hop, for transports that carry no abort signal.
      const ended = new AbortController()
      const subscriptionId = `linkedThread:${ctx.connectionId ?? 'local'}:${ctx.requestId ?? randomUUID()}`
      const end = (): void => ended.abort()
      ctx.signal?.addEventListener('abort', end, { once: true })
      ctx.runtime.parts.events.subscriptions.register(subscriptionId, end, ctx.connectionId)
      try {
        await relayLinkedThreadStream({
          origin,
          method: params.method,
          params: params.params,
          clientCapabilities: ctx.clientCapabilities ?? [],
          signal: ctx.signal?.aborted ? AbortSignal.abort() : ended.signal,
          emit
        })
      } finally {
        ctx.signal?.removeEventListener('abort', end)
        ctx.runtime.parts.events.subscriptions.cleanup(subscriptionId)
      }
    }
  }),
  defineMethod({
    name: 'linkedThread.read',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: LinkedThreadReadParams,
    handler: async (params, ctx) => {
      assertLinkedThreadRelayable('read', params.method)
      return relayLinkedThreadRead({
        origin: await ctx.runtime.resolveLinkedThreadOrigin(params.originEnvironmentId),
        method: params.method,
        params: params.params,
        clientCapabilities: ctx.clientCapabilities ?? [],
        signal: ctx.signal,
        timeoutMs: params.timeoutMs
      })
    }
  }),
  defineMethod({
    name: 'linkedThread.list',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: null,
    handler: (_params, { runtime }): { workers: LinkedThreadWorker[] } => {
      const db = runtime.parts.orchestration.getOrchestrationDb()
      return {
        workers: db.federatedDispatches.listActiveFederatedDispatches().map((dispatch) => {
          const context = db.dispatches.getDispatchContextById(dispatch.dispatch_id)
          const task = context ? db.tasks.getTask(context.task_id) : undefined
          return {
            dispatchId: dispatch.dispatch_id,
            title: task?.task_title ?? null,
            originEnvironmentId: dispatch.environment_id,
            originName: dispatch.environment_name,
            terminalHandle: dispatch.remote_terminal_handle
          }
        })
      }
    }
  }),
  defineMethod({
    name: 'linkedThread.terminalChat',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: LinkedThreadTerminalChatParams,
    handler: async (params, { runtime }) => {
      const terminal = await runtime.parts.queries.showTerminal(params.terminalHandle)
      const rows = runtime.parts.agents
        .getAgentStatusRowsForPane(makePaneKey(terminal.tabId, terminal.leafId))
        .filter((row) => row.providerSession && row.agentType)
        .sort((a, b) => b.receivedAt - a.receivedAt)
      const row = rows[0]
      return row?.providerSession && row.agentType
        ? {
            agent: row.agentType,
            sessionId: row.providerSession.id,
            transcriptPath: row.providerSession.transcriptPath ?? null
          }
        : null
    }
  })
]
