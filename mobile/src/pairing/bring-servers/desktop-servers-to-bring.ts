// Which of a just-paired desktop's relayed servers the phone offers to pair with directly.
import type { MobileRelayHost } from '../../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'

export type ServerToBring = Pick<MobileRelayHost, 'hostId' | 'label' | 'installationId'>

/** One server's identity across desktops and launches: its store when the desktop verified it. */
export function serverToBringKey(
  server: Pick<MobileRelayHost, 'hostId' | 'installationId'>
): string {
  return server.installationId ?? server.hostId
}

/**
 * Servers the desktop can relay to right now, other than its own WSL hosts (only the desktop reaches
 * those), servers this phone already pairs with directly, and ones it was already offered.
 */
export function selectDesktopServersToBring(
  hosts: readonly MobileRelayHost[],
  skip: { direct: ReadonlySet<string>; offered: ReadonlySet<string> }
): ServerToBring[] {
  const seen = new Set<string>()
  const picked: ServerToBring[] = []
  for (const host of hosts) {
    const key = serverToBringKey(host)
    if (
      host.wsl !== undefined ||
      host.relay !== 'ready' ||
      host.health !== 'available' ||
      (host.installationId !== undefined && skip.direct.has(host.installationId)) ||
      skip.offered.has(key) ||
      seen.has(key)
    ) {
      continue
    }
    seen.add(key)
    picked.push({
      hostId: host.hostId,
      label: host.label,
      ...(host.installationId === undefined ? {} : { installationId: host.installationId })
    })
  }
  return picked
}
