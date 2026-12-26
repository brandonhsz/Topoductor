import type { RpcMethodName } from '../rpc-contract/rpc-params-catalog.generated'

/** A worker this host placed on another server, which a viewer of this host may watch read-only. */
export type LinkedThreadWorker = {
  dispatchId: string
  title: string | null
  originEnvironmentId: string
  originName: string
  terminalHandle: string | null
}

/** The agent chat behind a worker's terminal on the host that runs it. */
export type LinkedThreadTerminalChat = {
  agent: string
  sessionId: string
  transcriptPath: string | null
}

/** How a viewer reaches a thread: through `relayEnvironmentId`, which names the origin in its own list. */
export type LinkedThreadRoute = {
  relayEnvironmentId: string
  relayName: string
  originEnvironmentId: string
  originName: string
}

/** Wraps a request so the relay forwards it, read-only, to the thread's origin. */
export function linkedThreadRequest(
  route: Pick<LinkedThreadRoute, 'originEnvironmentId'>,
  kind: 'subscribe' | 'read',
  method: string,
  params: unknown
): { method: RpcMethodName; params: unknown } {
  return {
    method: kind === 'subscribe' ? 'linkedThread.subscribe' : 'linkedThread.read',
    params: { originEnvironmentId: route.originEnvironmentId, method, params }
  }
}
