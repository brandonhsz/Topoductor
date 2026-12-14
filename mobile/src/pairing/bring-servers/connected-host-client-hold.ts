import type { HostClientAcquisition } from '../../transport/connection/host-client-acquisition-registry'
import type { RpcClientContextValue } from '../../transport/connection/rpc-client-context-contract'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

type HostClientSource<Client> = Pick<
  RpcClientContextValue,
  'acquire' | 'release' | 'getKnownState' | 'subscribeHostState'
> & { getAllClients: () => { hostId: string; client: Client }[] }

export type HeldHostClient<Client = RpcClient> = {
  client: Promise<Client | null>
  release: () => void
}

/** Holds the host's client until `release`; `client` is null when it doesn't connect in time. */
export function holdConnectedHostClient<Client = RpcClient>(
  source: HostClientSource<Client>,
  hostId: string,
  timeoutMs: number
): HeldHostClient<Client> {
  const acquisition: HostClientAcquisition = {}
  let settled = false
  let stop = (): void => {}
  const client = new Promise<Client | null>((resolve) => {
    const settle = (value: Client | null): void => {
      settled = true
      stop()
      resolve(value)
    }
    const check = (): void => {
      const found = source.getAllClients().find((entry) => entry.hostId === hostId)?.client
      if (!settled && found && source.getKnownState(hostId) === 'connected') {
        settle(found)
      }
    }
    source.acquire(hostId, acquisition)
    const timer = setTimeout(() => settle(null), timeoutMs)
    const unsubscribe = source.subscribeHostState(hostId, check)
    stop = () => {
      clearTimeout(timer)
      unsubscribe()
    }
    // A listener told at subscribe time settled before `stop` existed.
    if (settled) {
      stop()
      return
    }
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
