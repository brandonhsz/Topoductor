import type { getLocalPtyProvider } from '../../providers/pty/registry'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import type { TopodFeatureReadiness } from '../../runtime/rpc/startup/topod-readiness'
import { placeUnshownLiveTerminalsBestEffort } from '../../runtime/terminal/adoption/unshown-live-terminal-placement'
import type { createTopodStartupTiming } from '../diagnostics/topod-startup-timing'

/** Restored orchestration authority, the legacy terminal reconcile and unshown placement, in order. */
export async function restoreTopodTerminalAuthority(
  runtime: TopoRuntimeService,
  timed: ReturnType<typeof createTopodStartupTiming>['time'],
  readiness: TopodFeatureReadiness,
  localProvider: typeof getLocalPtyProvider,
  windowRestoresTerminals = false,
  startDesktopSweep?: () => void
): Promise<void> {
  if (windowRestoresTerminals) {
    runtime.parts.orchestration.startupWorkerAuthority.begin()
    readiness.open('orchestration')
  } else {
    await timed('orchestration', () =>
      runtime.parts.recovery.refreshRestoredOrchestrationAuthority()
    )
    readiness.open('orchestration')
    // Terminal inventory stays on the critical path: no latch, every client needs it at connect.
    await timed('reconcile-terminals', () =>
      runtime.parts.recovery.reconcileLegacyWorkerTerminals()
    )
    // Off the critical path: it waits for chat continuations and reports what they left.
    void runtime.parts.recovery.reportWorkerStopsAcrossRestartOnce()

    await placeUnshownLiveTerminalsBestEffort(runtime.parts.queries)
  }
  readiness.open('unshownPlacement')
  if (startDesktopSweep) {
    startDesktopSweep()
    return
  }
  runtime.parts.agents.agentTransitions.seedRestoredRows()
  void runtime.parts.sidebar.sidebarFacts?.reconcileSortStampTiers(localProvider())
}
