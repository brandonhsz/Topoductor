import type { Store } from '../../persistence/loading-store/store'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import type { AutomationService } from '../../automations/automation-service'
import { requireLoadedBotSubsystems } from '../../runtime/construction/bot-subsystems-slot'
import { isHostShuttingDown } from '../../host/host-shutdown-state'
import type { TopodUsageClients } from './topod-usage-service'
import { isFinalAutomationRunStatus } from '#shared/automations/history/automation-run'

type AutomationStore = Pick<Store, 'listAutomations' | 'listAutomationRuns'>

let stopScheduler: (() => void) | null = null

export function startTopodAutomations(
  runtime: TopoRuntimeService,
  store: Store,
  usage: TopodUsageClients,
  registerCleanup: (cleanup: () => void) => void,
  allowRemoteHostScheduling: boolean,
  onTelemetryTick?: () => unknown
): AutomationService {
  // Loaded before this host built its runtime.
  const service = requireLoadedBotSubsystems().createRuntimeAutomationService({
    store,
    runtime,
    ...usage,
    allowRemoteHostScheduling,
    ...(onTelemetryTick ? { onTelemetryTick } : {}),
    isHostQuitting: () => isHostShuttingDown() || runtime.parts.window.isFrozenForQuit()
  })
  stopScheduler = () => service.stop()
  // Stop before final profile flush so runs cannot persist afterward.
  registerCleanup(() => service.stop())
  service.start({ waitForWindow: !runtime.parts.window.canOpenRunTerminals() })
  return service
}

export function stopTopodAutomationScheduler(): void {
  stopScheduler?.()
}

export function topodHasEnabledAutomation(store: AutomationStore): boolean {
  return store.listAutomations().some((automation) => automation.enabled)
}

export function isTopodAutomationRunning(store: AutomationStore): boolean {
  return store.listAutomationRuns().some((run) => !isFinalAutomationRunStatus(run.status))
}
