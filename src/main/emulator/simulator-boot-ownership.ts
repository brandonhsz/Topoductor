import type { EmulatorShutdownOptions } from './backends/emulator-backend'
import { ensureSimulatorBooted, shutdownSimulatorDevice } from './simctl-simulator-devices'

/** The one record of which simulators Topo booted, kept per device rather than per session: a
 *  re-attach or an overlapping attach finds the simulator already Booted, yet Topo still owns it. */
export class SimulatorBootOwnership {
  private readonly bootedByTopo = new Set<string>()

  async boot(udid: string): Promise<void> {
    if (await ensureSimulatorBooted(udid)) {
      this.bootedByTopo.add(udid)
    }
  }

  /** Recycles a wedged boot without changing who owns the simulator. */
  async reboot(udid: string): Promise<void> {
    await shutdownSimulatorDevice(udid)
    await ensureSimulatorBooted(udid)
  }

  async shutdown(udid: string, options: EmulatorShutdownOptions = {}): Promise<void> {
    if (options.onlyIfBootedByTopo && !this.bootedByTopo.has(udid)) {
      return
    }
    await shutdownSimulatorDevice(udid)
    this.bootedByTopo.delete(udid)
  }
}
