import { isTopodInstallDirLive } from '../../managed-server/install/cleanup/topod-remote-gc'
import { slotsWithRunningProcesses } from '../../managed-server/install/topod-slot-processes'
import { remoteBasename } from '../../ssh/remote-host/ssh-remote-platform'
import type { TopodSlotOptions } from '../../managed-server/activation/topod-recovery-slot'

/** True unless both the server's pid file and a process scan prove nothing runs from the slot. */
export async function isWslTopodSlotInUse(
  slot: TopodSlotOptions,
  slotDir: string
): Promise<boolean> {
  if (await isTopodInstallDirLive(slot, slotDir)) {
    return true
  }
  const inUse = await slotsWithRunningProcesses(slot, [remoteBasename(slotDir, slot.host)])
  return !inUse || inUse.length > 0
}
