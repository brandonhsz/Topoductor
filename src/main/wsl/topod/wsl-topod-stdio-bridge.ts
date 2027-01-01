/** Each accepted loopback socket owns a pinned-Node wsl.exe stdio bridge. Avoid WSL localhost forwarding, whose startup refusal window and network-mode dependence make it unreliable. */
import {
  noteWslTopodBridgeKilledUnasked,
  observeWslTopodBridgeChannel,
  type WslTopodBridgeChannelEvents
} from './wsl-topod-bridge-activity'
import { watchWslTopodBridgeDial } from './wsl-topod-bridge-dials'
import {
  noteWslTopodBridgeDrop,
  timeWslTopodRunningCheck,
  type WslTopodBridgeDrop
} from './wsl-topod-bridge-drops'
import type { TopodHostTransport } from '../../managed-server/install/topod-host-transport'
import type { RemoteCommandChannel } from '../../managed-server/install/remote-install-transport'
import {
  TOPOD_STDIO_BRIDGE_DEPENDENCIES,
  startTopodStdioBridge,
  type TopodStdioBridgeDependencies
} from '../../managed-server/lifecycle/stdio-bridge/topod-stdio-bridge-provider'
import type { StartedPortForward } from '../../ssh/port-forwarding/ssh-port-forward-provider'
import {
  wasWslDistroLastSeenRunningSettled,
  wasWslDistroMayHaveStoppedSince
} from '../discovery/wsl-background-distro-gate'
import { settleQueuedWslExits } from '../execution/wsl-running-witness'
import { WSL_UNC_RUNNING_LEASE_MS } from '../filesystem/wsl-path-blocked-distro'
import {
  assertWslUncPathRunning,
  WslDistroStoppedError,
  WslDistroUnverifiableError
} from '../filesystem/wsl-unc-access-gate'

// One wsl.exe per socket and no SSH MaxSessions to share; this only bounds a leaky client's spawns.
const WSL_TOPOD_STDIO_BRIDGE_MAX_CHANNELS = 64
const MAX_RUNNING_READS_PER_DIAL = 3

export type WslTopodStdioBridgeOptions = {
  environmentId: string
  /** The distro each bridge child runs in; a dial is refused while it is stopped. */
  distro: string
  /** topod's loopback port inside the distro. */
  remotePort: number
  /** 0 picks a free one. */
  localPort: number
  label: string
  /** Each bridged socket's lifetime, for the liveness watch that rides the desktop's sockets. */
  events?: WslTopodBridgeChannelEvents
  /** The distro runs but topod doesn't; `openedAt` (performance.now()) is when that bridge opened. */
  onRefused?: (openedAt: number) => void
}

export async function listenWslTopodStdioBridge(
  transport: TopodHostTransport,
  options: WslTopodStdioBridgeOptions,
  dependencies: TopodStdioBridgeDependencies = TOPOD_STDIO_BRIDGE_DEPENDENCIES
): Promise<StartedPortForward> {
  const { distro, events, onRefused } = options
  const openedAt = new WeakMap<RemoteCommandChannel, number>()
  // A connect's own short-lived bridges have no events; their refusals say nothing about the host's.
  const noteDrop = (drop: WslTopodBridgeDrop): void => {
    if (events) {
      noteWslTopodBridgeDrop(distro, drop)
    }
  }
  const forward = await startTopodStdioBridge(
    transport,
    {
      id: `wsl-topod:${options.environmentId}`,
      connectionId: options.environmentId,
      localHost: '127.0.0.1',
      localPort: options.localPort,
      remoteHost: '127.0.0.1',
      remotePort: options.remotePort,
      label: options.label
    },
    {
      ...dependencies,
      onRefused: (channel) => {
        noteDrop('server_not_listening')
        onRefused?.(openedAt.get(channel) ?? performance.now())
      },
      ...(events ? { watchDial: () => watchWslTopodBridgeDial(distro) } : {}),
      openChannel: async (conn, bridge, dial) => {
        dial?.waitFor('running_check')
        // Without a live bridge, an external stop can go unnoticed and the next spawn would boot WSL.
        const bridgeProvesRunning = (): boolean =>
          events?.proving() === true &&
          // A sibling still open proves nothing once one dropped: a stop ends them one by one.
          wasWslDistroLastSeenRunningSettled(distro, {
            maxAgeMs: Math.min(WSL_UNC_RUNNING_LEASE_MS, performance.now() - events.lastDropAt())
          })
        let trusted = bridgeProvesRunning()
        if (trusted) {
          await settleQueuedWslExits()
          trusted = bridgeProvesRunning()
        }
        if (!trusted) {
          await timeWslTopodRunningCheck(distro, () =>
            assertRunningSinceLastDrop(distro, events)
          ).catch((error: unknown) => {
            noteDrop(
              error instanceof WslDistroStoppedError ? 'distro_stopped' : 'distro_unverified'
            )
            throw error
          })
        }
        dial?.waitFor('bridge_not_ready')
        const channel = noteWslTopodBridgeKilledUnasked(
          await dependencies.openChannel(conn, bridge).catch((error: unknown) => {
            noteDrop('bridge_start_failed')
            throw error
          }),
          distro
        )
        openedAt.set(channel, performance.now())
        return events ? observeWslTopodBridgeChannel(channel, events) : channel
      }
    },
    WSL_TOPOD_STDIO_BRIDGE_MAX_CHANNELS
  )
  const close = (): Promise<void> => {
    if (events?.proving()) {
      noteDrop('closed_by_topo')
    }
    return forward.close()
  }
  return { ...forward, close, dispose: () => void close() }
}

/** Reads the running list until one that began after the last sign of a stop names the distro. */
async function assertRunningSinceLastDrop(
  distro: string,
  events: WslTopodBridgeChannelEvents | undefined
): Promise<void> {
  for (let reads = 0; reads < MAX_RUNNING_READS_PER_DIAL; reads += 1) {
    const startedAt = performance.now()
    await assertWslUncPathRunning('', distro, { fresh: true })
    await settleQueuedWslExits()
    const dropped = events !== undefined && events.lastDropAt() >= startedAt
    if (!dropped && !wasWslDistroMayHaveStoppedSince(distro, startedAt)) {
      return
    }
  }
  throw new WslDistroUnverifiableError(distro)
}

type WslTopodStdioBridgeListen = (
  transport: TopodHostTransport,
  options: WslTopodStdioBridgeOptions
) => Promise<StartedPortForward>

/** A persisted local port may be taken by now; a free one beats no connection. */
export async function listenWslTopodStdioBridgeOnPreferredPort(
  transport: TopodHostTransport,
  options: WslTopodStdioBridgeOptions,
  listen: WslTopodStdioBridgeListen = listenWslTopodStdioBridge
): Promise<StartedPortForward> {
  try {
    return await listen(transport, options)
  } catch (error) {
    if (options.localPort === 0) {
      throw error
    }
    console.warn(
      `[wsl] Could not rebind local port ${options.localPort}; picking another:`,
      error instanceof Error ? error.message : error
    )
    return listen(transport, { ...options, localPort: 0 })
  }
}
