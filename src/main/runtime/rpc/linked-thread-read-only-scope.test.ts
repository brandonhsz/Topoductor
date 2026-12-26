import { describe, expect, it } from 'vitest'
import { TopoRuntimeService } from '../topo-runtime'
import type { RpcResponse } from './core'
import { RpcDispatcher } from './dispatcher'
import { loadAllRpcMethods } from './methods/rpc-method-registry'
import {
  declaresLinkedThreadReadOnly,
  denyRpcMethodForCaller,
  withReadOnly,
  type RpcCallerScope
} from './callers/rpc-caller-scope'
import {
  LINKED_THREAD_READ_ONLY_CLIENT_CAPABILITY,
  LINKED_THREAD_READ_ONLY_METHODS
} from '../../../shared/linked-threads/linked-thread-read-only-methods'

const ALL_RPC_METHODS = await loadAllRpcMethods()

const READ_ONLY_PAIRED: RpcCallerScope = { kind: 'runtime-paired', grants: [], readOnly: true }

function dispatchAs(scope: RpcCallerScope, method: string, params?: unknown): Promise<RpcResponse> {
  return new RpcDispatcher({
    runtime: new TopoRuntimeService(),
    methods: ALL_RPC_METHODS
  }).dispatch({ id: `req-${method}`, authToken: 'unused', method, params }, { callerScope: scope })
}

function errorCode(response: RpcResponse): string | null {
  return response.ok ? null : response.error.code
}

describe('read-only linked-thread callers', () => {
  it.each([
    'agentSession.send',
    'agentSession.cancel',
    'agentSession.respondToApproval',
    'agentSession.respondToQuestion',
    'agentSession.close',
    'terminal.send',
    'terminal.multiplex',
    'worktree.create',
    'settings.update'
  ])('are refused %s on the host, whatever their scope', async (method) => {
    for (const scope of [
      READ_ONLY_PAIRED,
      { kind: 'owner', readOnly: true } as const,
      { kind: 'mobile', readOnly: true } as const
    ]) {
      const response = await dispatchAs(scope, method, {})
      expect(errorCode(response)).toBe('forbidden')
    }
  })

  it('keep the read and subscribe methods they need', () => {
    for (const method of [
      'agentSession.subscribe',
      'nativeChat.subscribe',
      'nativeChat.readSession',
      'session.tabs.subscribe',
      'linkedThread.subscribe',
      'linkedThread.read',
      'status.get'
    ]) {
      expect(denyRpcMethodForCaller(READ_ONLY_PAIRED, method, 'workspace', undefined)).toBeNull()
    }
  })

  it('only name methods the host registers', () => {
    const registered = new Set<string>(ALL_RPC_METHODS.map((method) => method.name))
    for (const method of LINKED_THREAD_READ_ONLY_METHODS) {
      expect(registered.has(method), method).toBe(true)
    }
  })

  it('cannot relay a write through a linked hop', async () => {
    const response = await dispatchAs(READ_ONLY_PAIRED, 'linkedThread.read', {
      originEnvironmentId: 'env-b',
      method: 'agentSession.send',
      params: {}
    })
    expect(errorCode(response)).toBe('forbidden')
    const stream = await dispatchAs(READ_ONLY_PAIRED, 'linkedThread.read', {
      originEnvironmentId: 'env-b',
      method: 'terminal.subscribe',
      params: {}
    })
    expect(errorCode(stream)).toBe('forbidden')
  })

  it('latch only from the capability declared at authentication', () => {
    expect(declaresLinkedThreadReadOnly([LINKED_THREAD_READ_ONLY_CLIENT_CAPABILITY])).toBe(true)
    expect(declaresLinkedThreadReadOnly(['agent.launch.unstarted-tab.v1'])).toBe(false)
    expect(withReadOnly({ kind: 'owner' }, true)).toEqual({ kind: 'owner', readOnly: true })
    expect(withReadOnly({ kind: 'owner' }, false)).toEqual({ kind: 'owner' })
  })
})

describe('callers that are not read-only', () => {
  it('reach the same session writes as before', () => {
    expect(
      denyRpcMethodForCaller(
        { kind: 'runtime-paired', grants: [] },
        'agentSession.send',
        'workspace',
        undefined
      )
    ).toBeNull()
  })
})
