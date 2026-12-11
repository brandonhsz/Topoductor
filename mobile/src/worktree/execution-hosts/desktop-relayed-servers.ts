import type { MobileRelayHost } from '../../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { decodeHostStatusReply, readHostStatusReply } from '../../query/host-status-query'
import { relaysToServers } from './execution-host-scoped-rpc-client'
import { relayHostsFeed } from './relay-hosts-feed'

/** The other servers a paired desktop relays this phone to: none when it can't, null when the read failed. */
export async function readDesktopRelayedServers(
  client: RpcClient
): Promise<readonly MobileRelayHost[] | null> {
  const status = await readHostStatusReply(client)
    .then((reply) => decodeHostStatusReply(reply)?.status ?? null)
    .catch(() => null)
  if (!relaysToServers(client, status?.capabilities ?? [])) {
    return []
  }
  const hosts = await relayHostsFeed(client).read()
  // Its own WSL hosts hold the desktop's projects, so they stay part of the desktop.
  return hosts?.filter((host) => host.wsl === undefined) ?? null
}
