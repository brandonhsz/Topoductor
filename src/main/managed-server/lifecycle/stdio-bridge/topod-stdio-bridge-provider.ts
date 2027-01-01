// Lost channels drop their sockets but keep the listener; tunnel reconnect logic owns recovery.
import { access } from 'node:fs/promises'
import { TopodStdioBridgeUnavailableError } from '../../../topod/diagnostics/topod-host-unavailable'
import type { TopodHostTransport } from '../../install/topod-host-transport'
import {
  checkTopodStdioBridge,
  openTopodStdioBridgeChannel,
  resolveTopodStdioBridge,
  type TopodStdioBridge
} from './topod-stdio-bridge'
import {
  listenTopodStdioBridge,
  TopodStdioBridgeLoginLostError,
  type TopodStdioBridgeDial
} from './topod-stdio-bridge-listener'

import type { RemoteCommandChannel } from '../../install/remote-install-transport'
import type { SshConnection } from '../../../ssh/connection/ssh-connection'
import type {
  PortForwardStartOptions,
  SshPortForwardProvider,
  StartedPortForward
} from '../../../ssh/port-forwarding/ssh-port-forward-provider'

export type TopodStdioBridgeDependencies = {
  resolveBridge: (conn: TopodHostTransport, port: number) => Promise<TopodStdioBridge>
  checkBridge: (conn: TopodHostTransport, bridge: TopodStdioBridge) => Promise<unknown>
  openChannel: (
    conn: TopodHostTransport,
    bridge: TopodStdioBridge,
    dial?: TopodStdioBridgeDial
  ) => Promise<RemoteCommandChannel>
  /** The host answered that nothing listens on topod's port. */
  onRefused?: (channel: RemoteCommandChannel) => void
  watchDial?: () => TopodStdioBridgeDial
  controlSocketExists: (path: string) => Promise<boolean>
}

export const TOPOD_STDIO_BRIDGE_DEPENDENCIES: TopodStdioBridgeDependencies = {
  resolveBridge: resolveTopodStdioBridge,
  checkBridge: checkTopodStdioBridge,
  openChannel: openTopodStdioBridgeChannel,
  controlSocketExists: (path) =>
    access(path).then(
      () => true,
      () => false
    )
}

export class TopodStdioBridgePortForwardProvider implements SshPortForwardProvider {
  constructor(
    private readonly dependencies: TopodStdioBridgeDependencies = TOPOD_STDIO_BRIDGE_DEPENDENCIES
  ) {}

  canHandle(conn: SshConnection): boolean {
    return conn.getClient() !== null || conn.usesSystemSshTransport()
  }

  start(conn: SshConnection, options: PortForwardStartOptions): Promise<StartedPortForward> {
    return startTopodStdioBridge(conn, options, restoringSharedLogin(conn, this.dependencies))
  }
}

/** After the shared login ends, every waiting socket would log in, and ask, by itself; one login must serve them all. */
function restoringSharedLogin(
  conn: SshConnection,
  deps: TopodStdioBridgeDependencies
): TopodStdioBridgeDependencies {
  // Stays false where ssh cannot share a login; each socket must then log in by itself.
  let wasUp = false
  let restoring: Promise<unknown> | null = null
  const hasEnded = async (): Promise<boolean> => {
    const socketPath = conn.sharedLoginSocketPath()
    if (socketPath === null) {
      return false
    }
    // OpenSSH removes this socket when the login behind it ends.
    const isUp = await deps.controlSocketExists(socketPath)
    wasUp ||= isUp
    return wasUp && !isUp
  }
  return {
    ...deps,
    checkBridge: async (host, bridge) => {
      const verdict = await deps.checkBridge(host, bridge)
      // Notes a login that may end before the first socket needs it.
      await hasEnded()
      return verdict
    },
    openChannel: async (host, bridge) => {
      if (await hasEnded()) {
        restoring ??= deps.checkBridge(host, bridge).finally(() => {
          restoring = null
        })
        // The user's own ControlMaster may keep its socket at another path, so a missing one proves nothing by itself.
        if ((await restoring) !== 'running' && (await hasEnded())) {
          throw new TopodStdioBridgeLoginLostError(
            'The shared SSH login ended and could not be restored.'
          )
        }
      }
      return deps.openChannel(host, bridge)
    }
  }
}

export async function startTopodStdioBridge(
  host: TopodHostTransport,
  options: PortForwardStartOptions,
  deps: TopodStdioBridgeDependencies,
  maxChannels?: number
): Promise<StartedPortForward> {
  let bridge: Promise<TopodStdioBridge> | null = null
  // Retry failed bridge resolution on the next socket.
  const resolveBridge = (): Promise<TopodStdioBridge> => {
    bridge ??= deps.resolveBridge(host, options.remotePort).catch((error: unknown) => {
      bridge = null
      throw error
    })
    return bridge
  }
  try {
    await deps.checkBridge(host, await resolveBridge())
  } catch (error) {
    if (error instanceof TopodStdioBridgeUnavailableError) {
      throw error
    }
    // Lost contact does not prove bridge absence; let new sockets resolve it again.
    console.warn('[ssh] Topo stdio bridge check was unverifiable:', error)
  }
  return listenTopodStdioBridge(
    options,
    async (dial) => {
      const resolved = await resolveBridge()
      return { channel: await deps.openChannel(host, resolved, dial), mode: resolved.mode }
    },
    maxChannels,
    deps.onRefused,
    deps.watchDial
  )
}
