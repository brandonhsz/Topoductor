import { setTimeout as delay } from 'node:timers/promises'
import { resolveTopodRemoteContext } from '../../managed-server/install/topod-remote-context'
import { followLinuxServerSelection } from '../../managed-server/lifecycle/topod-bun-after-connect'
import { readWslDistroDriveFreeKb } from '../discovery/wsl-distro-disk-space'
import { withStopFencedWslLivenessTransport } from './liveness/wsl-topod-liveness-transport'

// Unpacking uses this machine's own CPU and disk, so terminals being restored go first.
const AFTER_CONNECT_MS = 30_000

/** After a connect that serves. Its transport never boots the distro, so a stop meanwhile just ends this. */
export async function followWslServerSelection(
  distro: string,
  environmentId: string
): Promise<void> {
  await delay(AFTER_CONNECT_MS, undefined, { ref: false })
  const target = { kind: 'wsl', id: environmentId, distro, label: distro } as const
  await followLinuxServerSelection({
    environmentId,
    withContext: (run) =>
      withStopFencedWslLivenessTransport<void>(
        target,
        async (transport) => {
          await run(await resolveTopodRemoteContext(target, transport))
        },
        async () => {}
      ),
    readBackingDiskFreeKb: () => readWslDistroDriveFreeKb(distro)
  })
}
