import type { Store } from '../../persistence/loading-store/store'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import { startWorkspaceCleanupRunner } from '../../workspaces/cleanup/workspace-cleanup-runner-startup'
import { getWorkspaceCleanupRunner } from '../../workspaces/cleanup/workspace-cleanup-runner-registry'
import { topodAutomationsKeepHostBusy, startTopodAutomations } from './topod-automations'
import type { TopodUsageClients } from './topod-usage-service'

/** The host's own background jobs: automation schedules and workspace cleanup rules. */
export function startTopodSchedulers(
  runtime: TopoRuntimeService,
  store: Store,
  usage: TopodUsageClients,
  registerCleanup: (cleanup: () => void) => void
): void {
  startTopodAutomations(runtime, store, usage, registerCleanup)
  const cleanupRunner = startWorkspaceCleanupRunner(runtime, store)
  registerCleanup(() => cleanupRunner?.stop())
}

/** A cleanup run mid-removal must finish before idle exit, like a pending automation run. */
export function topodSchedulersKeepHostBusy(runtime: TopoRuntimeService, store: Store): boolean {
  return (
    topodAutomationsKeepHostBusy(store) || getWorkspaceCleanupRunner(runtime)?.isRunning() === true
  )
}
