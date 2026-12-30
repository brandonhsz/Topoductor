import { registerAgentCliConsent } from '../runtime/host-runtime-capabilities'
import { agentCliAutoUpdate } from '../runtime/construction/runtime-agent-cli-auto-update'
import { join } from 'node:path'
import type { DesktopCore } from './desktop-core'
import type { Store } from '../persistence/loading-store/store'
import { startBrowserAutomation } from './desktop-core-browser-automation-startup'
import { startDesktopAgentHooks } from '../agent-hooks/installation/managed-agent-hook-startup'
import { bindFirstCliLaunch } from '../agent-hooks/installation/first-cli-launch-hook-notice'
import { shouldInstallManagedHooks } from '../startup/configure-process'
import { installFirstWorkRenameHookSubscription } from '../agent-hooks/first-work/first-work-rename-hook-subscription'
import { installExternalWorktreeLineageAdoption } from '../workspaces/lineage/external-worktree-lineage-adoption-hook'
import { firstWorkRenameDeps } from '../agent-hooks/first-work/first-work-rename-runtime'
import { initializeMainProcessAccountServices } from '../startup/agent-accounts/main-process-account-services'
import {
  initializeMainProcessRuntime,
  configureRuntimeServices
} from '../startup/runtime-startup/main-process-runtime-service'
import { loadStoredBotGroups } from '../bots/groups/bot-group-runtime-registry'
import { desktopAutomationService, loadBotSubsystemsForProfile } from './bot-subsystems-demand'
import { createRendererShutdownCheckpointService } from './renderer-shutdown-checkpoint-service'
import { setupMainProcessPlugins } from '../startup/plugin-startup/lazy-main-process-plugins'
import { prepareWorktreeRemovalsForStore } from '../workspaces/removal/worktree-removal-records-load'
import {
  registerDeferredDesktopCoreServices,
  scheduleDeferredMaintenance,
  startDeferredProviderSync,
  WORKTREE_TRASH_SWEEP_FALLBACK_MS
} from './desktop-core-deferred-maintenance'
import { logStartupMilestone } from '../diagnostics/startup-diagnostics'
import { repairDuplicatePtyPanesOnStart } from '../runtime/terminal/identity/moved-pane-owner-rekey'
import { agentHookServer } from '../agent-hooks/server/agent-hook-server'
import { installHookStatusSessionTabsRepublish } from '../agent-hooks/runtime/hook-status-session-tabs-republish'
import { installRepoMaintenanceIdleGate } from '../workspaces/catalog/repo-maintenance-idle-gate'
import { startSkillTransactionRecovery } from '../skills/transaction-state/lazy-skill-transaction-startup-recovery'
import { initCohortClassifier } from '../telemetry/cohort-classifier'
import {
  createAutomationRunsDailyOutcomeReporter,
  createOrchestrationDailyOutcomeReporter
} from '../telemetry/daily-outcome-reporters'
import { setOrchestrationPreRetirementHook } from '../runtime/orchestration/db/maintenance/orchestration-db-maintenance'
import { initOnboardingCohortClassifier } from '../telemetry/onboarding-cohort-classifier'
import { StatsCollector } from '../stats/collector'
import { UsageWorktreeHistory } from '../usage/worktree-attribution/usage-worktree-history'
import { feedAgentSessionStats } from '../stats/agent-session-stats-feed'
import { feedPRRefreshStats } from '../stats/pr-refresh-stats-feed'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import { bindCustomAcpAgentsStore } from '../acp/launch/custom-acp-launch-registry'
import { bindCustomCliAgentsStore } from '../agent-launch/custom-cli-agent-registry'

import type {
  DesktopCoreComposition,
  DesktopCoreNative,
  DesktopCorePaths
} from './desktop-core-composition-types'
import { loadOrchestrationDbClassIfPresent } from '../runtime/orchestration/db/orchestration-db-class'
export type { DesktopCoreComposition, DesktopCoreNative, DesktopCorePaths }

function startCoreObservers(core: DesktopCore, store: Store, deps: DesktopCoreComposition): void {
  const { native, paths } = deps
  core.uninstallRepoMaintenanceIdleGate = installRepoMaintenanceIdleGate({
    isQuitting: native.isQuitting,
    isOnBatteryPower: native.isOnBatteryPower,
    subscribeBattery: native.subscribeBattery,
    getWorkingAgentCount: native.getWorkingAgentCount,
    getActiveAgentWorktreeIds: native.getMaintenanceActiveWorktreeIds,
    getRepoPathById: (repoId) => store.getRepo(repoId)?.path,
    isShallowRepackEnabled: () => store.getSettings().experimentalShallowCloneRepack === true
  })
  core.uninstallHookStatusRepublish = installHookStatusSessionTabsRepublish(
    agentHookServer,
    () => core.runtime?.parts.tabs
  )
  core.skillTransactionRecovery = startSkillTransactionRecovery(paths.userData)
  // Hydrate repo count before IPC/window tracking; cohort classification reads it synchronously.
  initCohortClassifier(store)
  initOnboardingCohortClassifier(store)
  core.stats = new StatsCollector()
  feedAgentSessionStats(core.stats, agentHookServer)
  feedPRRefreshStats(core.stats, () => store.getRepos())
  const usageWorktrees = new UsageWorktreeHistory(
    store,
    join(getCanonicalUserDataPath(), 'topo-usage-worktree-history.json')
  )
  core.usageWorktreeHistory = usageWorktrees
  const usage = native.startUsageBackend(usageWorktrees)
  core.claudeUsage = usage.claudeUsage
  core.codexUsage = usage.codexUsage
}

/** Composes the desktop application core into `core`, in startup order, over the opened profile Store. */
export async function composeDesktopCore(
  core: DesktopCore,
  deps: DesktopCoreComposition
): Promise<void> {
  const { store, paths, native } = deps
  deps.registerCleanup(bindCustomAcpAgentsStore(store))
  deps.registerCleanup(bindCustomCliAgentsStore(store))
  // Load interrupted deletion records before listings so first paint shows Deleting.
  await prepareWorktreeRemovalsForStore(store)
  native.startObservers()
  startCoreObservers(core, store, deps)
  await initializeMainProcessAccountServices(core, {
    store,
    homePath: paths.home,
    isQuitting: native.isQuitting,
    openExternal: native.openExternal
  })
  // Serve answers phones and paired desktops at once; a desktop profile without them loads them on demand.
  // Restart recovery reads an existing orchestration database synchronously during construction.
  await Promise.all([
    loadBotSubsystemsForProfile(store, native.isServeMode()),
    loadOrchestrationDbClassIfPresent(store)
  ])
  const runtime = initializeMainProcessRuntime(core, {
    store,
    stats: core.stats!,
    userDataPath: paths.userData,
    isPackaged: paths.isPackaged,
    servedTopoProfileId: native.servedTopoProfileId(),
    desktopHost: native.desktopHost,
    awaitLocalPtyProviderStartup: deps.awaitLocalPtyProviderStartup,
    registerCleanup: deps.registerCleanup
  })
  await loadStoredBotGroups(runtime)
  if (!native.isServeMode()) {
    // Converted only by the desktop quit.
    runtime.parts.orchestration.allowOrchestrationDbConversion()
    setOrchestrationPreRetirementHook(createOrchestrationDailyOutcomeReporter(store))
  }
  const { windowOwnership } = runtime.parts.window
  core.rendererCheckpoint = createRendererShutdownCheckpointService(
    store,
    (session) => runtime.parts.resume.quitResumeRecordsFor(session),
    (session, partition) => runtime.parts.resume.shutdownReconnectFactsFor(session, partition),
    {
      ownerOf: (workspace) => windowOwnership.ownerOf(workspace),
      shareOf: (windowKey, workspace) => windowOwnership.shareOf(windowKey, workspace),
      updateWindowView: (key, update) => windowOwnership.updateWindowView(key, update),
      hasSecondaryClaims: () => windowOwnership.hasSecondaryClaims(),
      runtimeRehydration: windowOwnership.runtimeRehydration
    }
  )
  core.automations = desktopAutomationService(runtime, {
    store,
    runtime,
    claudeUsage: core.claudeUsage!,
    codexUsage: core.codexUsage!,
    // Remote clients mirror schedules; only server processes execute remote_host_service ownership.
    allowRemoteHostScheduling: native.isServeMode(),
    // A macOS update closes windows long before will-quit.
    isHostQuitting: () => native.isQuitting() || native.isNativeUpdateInstallUnderWay(),
    onTelemetryTick: native.isServeMode()
      ? undefined
      : createAutomationRunsDailyOutcomeReporter(store)
  })
  configureRuntimeServices(core, runtime, {
    store,
    userDataPath: paths.userData,
    isPackaged: paths.isPackaged
  })
  installFirstWorkRenameHookSubscription(firstWorkRenameDeps(store, runtime))
  installExternalWorktreeLineageAdoption(runtime, () => store)
  await setupMainProcessPlugins(core, store)
  startBrowserAutomation(core, runtime, native, paths.userData)
  const { promise: providerMaintenanceReady, resolve: releaseProviderMaintenance } =
    Promise.withResolvers<void>()
  registerDeferredDesktopCoreServices(
    core,
    runtime,
    store,
    native.isQuitting,
    providerMaintenanceReady
  )
  scheduleDeferredMaintenance(runtime, store, deps, () => releaseProviderMaintenance())
  native.startThemeAndSpeech(WORKTREE_TRASH_SWEEP_FALLBACK_MS)
  startDeferredProviderSync(providerMaintenanceReady, deps)
  // Register launch reconciliation now; defer background probes and scratch cleanup until first paint.
  startDesktopAgentHooks({
    store,
    providerMaintenanceReady,
    isPackaged: paths.isPackaged,
    installManagedHooks: shouldInstallManagedHooks(!paths.isPackaged),
    isQuitting: native.isQuitting,
    resolveCodexAccountHomes: () =>
      core.codexRuntimeHome?.getManagedHostAccountHomesForSessionDiscovery() ?? [],
    resolveCodexLaunchHome: () => {
      if (!core.codexRuntimeHome) {
        throw new Error('Codex runtime home service is not initialized')
      }
      return core.codexRuntimeHome.resolveHostCodexHomePathForLaunchReadOnly()
    }
  })
  bindFirstCliLaunch({ store, sendToPty: runtime.parts.window.sendAgentHookNotice })
  native.startCrashObservers()
  // Await duplicate-pane repair behind queued writes; all later phases must read the repaired tree.
  await repairDuplicatePtyPanesOnStart(store.parts.layoutCommands, runtime.parts)
  registerAgentCliConsent(runtime, store)
  agentCliAutoUpdate(runtime).activate()
  logStartupMilestone('services-initialized')
}
