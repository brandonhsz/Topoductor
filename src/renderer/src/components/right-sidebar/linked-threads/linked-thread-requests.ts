import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  linkedThreadRequest,
  type LinkedThreadRoute,
  type LinkedThreadTerminalChat,
  type LinkedThreadWorker
} from '../../../../../shared/linked-threads/linked-thread-worker'
import type { RpcMethodName } from '../../../../../shared/rpc-contract/rpc-params-catalog.generated'

export type LinkedThreadRelay = { environmentId: string; name: string }

export type LinkedThreadListing = {
  relay: LinkedThreadRelay
  workers: LinkedThreadWorker[]
  error: string | null
}

/** Workers each connected server placed on servers this desktop may not be paired with. */
export async function listLinkedThreadWorkers(
  relays: readonly LinkedThreadRelay[]
): Promise<LinkedThreadListing[]> {
  return Promise.all(
    relays.map(async (relay) => {
      try {
        const result = await callRuntimeRpc<{ workers: LinkedThreadWorker[] }>(
          { kind: 'environment', environmentId: relay.environmentId },
          'linkedThread.list',
          undefined,
          { timeoutMs: 15_000 }
        )
        return { relay, workers: result.workers, error: null }
      } catch (error) {
        return {
          relay,
          workers: [],
          error: error instanceof Error ? error.message : String(error)
        }
      }
    })
  )
}

/** The worker's agent chat, read from the host that runs it through the relay's read-only hop. */
export async function resolveLinkedThreadChat(
  route: LinkedThreadRoute,
  terminalHandle: string
): Promise<LinkedThreadTerminalChat | null> {
  const request = linkedThreadRequest(route, 'read', 'linkedThread.terminalChat', {
    terminalHandle
  })
  return callRuntimeRpc<LinkedThreadTerminalChat | null>(
    { kind: 'environment', environmentId: route.relayEnvironmentId },
    request.method as RpcMethodName,
    request.params,
    { timeoutMs: 20_000 }
  )
}
