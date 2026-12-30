/** A reconnect that found the same topod on the same port keeps its bridge; only its facts change. */
import type { WslTopodConnection } from './wsl-topod-connection-types'
import type { WslTopodLaunch } from '../wsl-topod-launch-contract'

/** The connection with the launch's facts and offer, or null when none of them changed. */
export function refreshedWslTopodConnection(
  connection: WslTopodConnection,
  launch: Extract<WslTopodLaunch, { outcome: 'ready' }>,
  pairingOffer: string
): WslTopodConnection | null {
  const deferredUpdate = launch.deferredUpdate ?? null
  const { fullVersion, pid, linuxUser, defaultLinuxUser } = launch
  const changed =
    pairingOffer !== connection.pairingOffer ||
    fullVersion !== connection.fullVersion ||
    pid !== connection.pid ||
    linuxUser !== connection.linuxUser ||
    defaultLinuxUser !== connection.defaultLinuxUser ||
    JSON.stringify(deferredUpdate) !== JSON.stringify(connection.deferredUpdate)
  if (!changed) {
    return null
  }
  return {
    ...connection,
    pairingOffer,
    fullVersion,
    pid,
    linuxUser,
    defaultLinuxUser,
    deferredUpdate
  }
}
