import {
  agentCliAutoUpdate,
  disposeAgentCliAutoUpdate
} from '../../runtime/construction/runtime-agent-cli-auto-update'
import type { AutomationService } from '../../automations/automation-service'
import type { Store } from '../../persistence/loading-store/store'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import { startWorkspaceCleanupRunner } from '../../workspaces/cleanup/workspace-cleanup-runner-startup'
import { getWorkspaceCleanupRunner } from '../../workspaces/cleanup/workspace-cleanup-runner-registry'
import {
  isTopodAutomationRunning,
  topodHasEnabledAutomation,
  startTopodAutomations
} from './topod-automations'
import type { TopodUsageClients } from './topod-usage-service'

/** The host's own background jobs: automation schedules and workspace cleanup rules. */
export function startTopodSchedulers(
  runtime: TopoRuntimeService,
  store: Store,
  usage: TopodUsageClients,
  registerCleanup: (cleanup: () => void) => void,
  host?: {
    desktopProfile?: boolean
    windowRestoresTerminals?: boolean
    getAutomationTelemetryTick?: () => (() => unknown) | undefined
  }
): { automations: AutomationService } {
  const automations = startTopodAutomations(
    runtime,
    store,
    usage,
    registerCleanup,
    !host?.desktopProfile,
    host?.getAutomationTelemetryTick?.()
  )
  const cleanupRunner = startWorkspaceCleanupRunner(runtime, store)
  registerCleanup(() => cleanupRunner?.stop())
  void store.parts.metadata.gcStaleWorktreeMeta().catch((error) => {
    console.warn('[worktrees] Failed to collect stale worktree metadata:', error)
  })
  agentCliAutoUpdate(runtime).activate(
    Boolean(host?.desktopProfile) && !host?.windowRestoresTerminals
  )
  registerCleanup(() => disposeAgentCliAutoUpdate(runtime))
  return { automations }
}

/** A cleanup run mid-removal must finish before idle exit, like a pending automation run. */
export function topodSchedulersKeepHostBusy(runtime: TopoRuntimeService, store: Store): boolean {
  return topodHasEnabledAutomation(store) || isTopodBackgroundJobRunning(runtime, store)
}

/** Work under way now; a schedule that only waits for its time doesn't count. */
export function isTopodBackgroundJobRunning(runtime: TopoRuntimeService, store: Store): boolean {
  return (
    agentCliAutoUpdate(runtime).loaded?.installing() === true ||
    isTopodAutomationRunning(store) ||
    getWorkspaceCleanupRunner(runtime)?.isRunning() === true
  )
}
