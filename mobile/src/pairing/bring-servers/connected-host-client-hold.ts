import type { HostClientAcquisition } from '../../transport/connection/host-client-acquisition-registry'
import type { RpcClientContextValue } from '../../transport/connection/rpc-client-context-contract'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

type HostClientSource = Pick<
  RpcClientContextValue,
  'acquire' | 'release' | 'getKnownState' | 'getAllClients' | 'subscribeHostState'
>

export type HeldHostClient = { client: Promise<RpcClient | null>; release: () => void }

/** Holds the host's client until `release`; `client` is null when it doesn't connect in time. */
export function holdConnectedHostClient(
  source: HostClientSource,
  hostId: string,
  timeoutMs: number
): HeldHostClient {
  const acquisition: HostClientAcquisition = {}
  let stop = (): void => {}
  const client = new Promise<RpcClient | null>((resolve) => {
    const settle = (value: RpcClient | null): void => {
      stop()
      resolve(value)
    }
    const check = (): void => {
      const found = source.getAllClients().find((entry) => entry.hostId === hostId)?.client
      if (found && source.getKnownState(hostId) === 'connected') {
        settle(found)
      }
    }
    const timer = setTimeout(() => settle(null), timeoutMs)
    const unsubscribe = source.subscribeHostState(hostId, check)
    stop = () => {
      clearTimeout(timer)
      unsubscribe()
    }
    source.acquire(hostId, acquisition)
    check()
  })
  return {
    client,
    release: () => {
      stop()
      source.release(hostId, acquisition)
    }
  }
}
