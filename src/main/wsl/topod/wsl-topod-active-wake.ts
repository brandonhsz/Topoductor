import { TopodActiveReadinessError } from '../../managed-server/activation/topod-active-readiness'
import type { TopodSlotOptions } from '../../managed-server/activation/topod-recovery-slot'
import { wakeAlreadyActiveTopod } from '../../managed-server/lifecycle/topod-already-active-wake'
import { WslDistroNotRunningError } from './connection/wsl-topod-connection-errors'
import type { WslTopodDeployOptions } from './wsl-topod-launch-contract'

/** Probes a slot this connect did not start itself, starting it first if it stopped. */
export async function wakeThenProbeWslTopod<T>(
  { slot, distro, woken }: { slot: TopodSlotOptions; distro: string; woken: boolean },
  { requireRunning }: Pick<WslTopodDeployOptions, 'requireRunning'>,
  probe: () => Promise<T>
): Promise<T> {
  // A stopped distro ended the active slot with it; the one-fence deploy already woke it.
  await (woken ? null : wakeAlreadyActiveTopod(slot))
  // Why once more: on a distro still booting, the topod the wake saw serving can exit before
  // the probe; that is a stopped slot to start, not a failed connect.
  return probe().catch(async (error: unknown) => {
    if (!(error instanceof TopodActiveReadinessError) || error.verdict !== 'exited') {
      throw error
    }
    // A `wsl --shutdown` during a no-boot connect must not be undone by this second wake.
    if (requireRunning && !(await requireRunning())) {
      throw new WslDistroNotRunningError(distro)
    }
    await wakeAlreadyActiveTopod(slot)
    return probe()
  })
}
