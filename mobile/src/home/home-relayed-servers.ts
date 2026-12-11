// Servers a paired desktop relays this phone to, as Home's own computer rows.
import type { MobileRelayHost } from '../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'

export type HomeRelayedServerStatus = 'available' | 'connecting' | 'update-needed' | 'offline'

export type HomeRelayedServer = {
  /** The server's store when the desktop verified it, so two desktops relaying it list it once. */
  key: string
  hostId: MobileRelayHost['hostId']
  label: string
  /** The paired desktop the phone reaches it through. */
  desktopHostId: string
  desktopName: string
  status: HomeRelayedServerStatus
}

export type HomeRelayingDesktop = {
  hostId: string
  name: string
  /** Connected, with a list read on this connection; otherwise its servers show as last listed, offline. */
  live: boolean
  servers: readonly MobileRelayHost[] | undefined
}

const STATUS_RANK: Record<HomeRelayedServerStatus, number> = {
  available: 3,
  connecting: 2,
  'update-needed': 1,
  offline: 0
}

function relayedStatus(host: MobileRelayHost, live: boolean): HomeRelayedServerStatus {
  if (!live || host.relay === 'unavailable') {
    return 'offline'
  }
  if (host.relay === 'update-needed') {
    return 'update-needed'
  }
  if (host.health === 'available') {
    return 'available'
  }
  return host.health === 'connecting' || host.health === 'waking' || host.health === 'provisioning'
    ? 'connecting'
    : 'offline'
}

/**
 * Each relayed server once, through the desktop that reaches it best (first in Home's order on a tie),
 * leaving out the desktops' own WSL hosts and servers this phone pairs with directly, which list as
 * their own rows. `direct` answers per desktop: a LAN-only pairing never hides a server relayed off it.
 */
export function homeRelayedServers(
  desktops: readonly HomeRelayingDesktop[],
  direct: (desktopHostId: string) => ReadonlySet<string>
): HomeRelayedServer[] {
  const picked = new Map<string, HomeRelayedServer>()
  for (const desktop of desktops) {
    const directHere = direct(desktop.hostId)
    for (const host of desktop.servers ?? []) {
      if (host.wsl !== undefined || (host.installationId && directHere.has(host.installationId))) {
        continue
      }
      const key = host.installationId ?? host.hostId
      const row: HomeRelayedServer = {
        key,
        hostId: host.hostId,
        label: host.label,
        desktopHostId: desktop.hostId,
        desktopName: desktop.name,
        status: relayedStatus(host, desktop.live)
      }
      const earlier = picked.get(key)
      if (!earlier || STATUS_RANK[row.status] > STATUS_RANK[earlier.status]) {
        picked.set(key, row)
      }
    }
  }
  return [...picked.values()]
}
