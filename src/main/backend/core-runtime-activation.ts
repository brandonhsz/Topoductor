import { finishDesktopRuntime } from './desktop-runtime-shutdown'
import { recoverRestoredTerminals } from '../startup/pty-startup/reboot-recovery'
import { desktopStatusSweep } from '../startup/pty-startup/desktop-terminal-restore'
import type { CodexRuntimeHomeService } from '../codex-accounts/runtime-home-service'
import { stopQuitService } from '../startup/quit/quit-service-stop'
import type { BackendCoreHost } from './core-runtime'
import type { TopodHandle } from '../topod/serve-startup/topod-start-contract'
import type { BackendCoreProfileShutdown } from './core-profile-shutdown'
import { installBackendProviderRoutes, prepareBackendDaemon } from './core-daemon-startup'
import { prepareWorktreeRemovalsForStore } from '../workspaces/removal/worktree-removal-records-load'
import { worktreeRemovalLifetime } from '../workspaces/removal/worktree-removal-lifetime'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  describeTopodBindExposure,
  resolveTopodBindHost
} from '../../shared/remote-runtime/topod-lifecycle/topod-bind-address'
import {
  startTopodAgentSessionRecordStoreOpen,
  stopTopodStructuredAgentSessions
} from '../topod/host-lifecycle/topod-lifecycle'
import type { BackendServiceCleanup } from './service-composition'
import { closeRemoteServerUpdater } from '../runtime/hosts/management/remote-server-updater'
import { bindTopodStopTerminalAdmission } from '../topod/host-lifecycle/managed-stop/topod-stop-terminal-admission'
import { beginTopodIdleExit } from '../topod/host-lifecycle/idle-exit/topod-managed-idle-exit-host'
import {
  topodSchedulersKeepHostBusy,
  startTopodSchedulers
} from '../topod/host-runtime/topod-schedulers'
import {
  changedAiVaultSearchSettings,
  type AiVaultSearchSettings
} from '../../shared/ai-vault/search/ai-vault-search-settings'
import { adoptWslHostLoginEnvironmentLogged } from '../topod/host-runtime/topod-wsl-host-login-environment'
import { createTopodStartupTimingForHost } from '../topod/diagnostics/topod-startup-timing'
import { restoreTopodTerminalAuthority } from '../topod/host-runtime/topod-restored-terminal-authority'
import { installTopodFeatureReadiness } from '../runtime/rpc/startup/topod-readiness'
import { registerRuntimeMetadataCleanup } from './runtime-metadata-cleanup'
import { setGiteaApiBaseUrlResolver } from '../gitea/auth-config'
import { isAgentStatusHooksEnabled } from '../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import {
  commitTopodCandidateWithHealth,
  topodCandidateUncommitted
} from '../topod/host-lifecycle/topod-supervisor-channel'
import { installTopodConnectorHost } from '../topod/topod-topo-account'
import {
  attachTopodRuntimeServices,
  maintainTopodOrchestrationDbAtQuit,
  publishTopodRuntimeGraph,
  registerTopodRuntimeShutdownSteps,
  repairTopodDuplicatePtyPanes,
  startTopodHostSearchAndModels,
  startTopodManagedRuntimeReleases,
  sweepTopodWorktreeTrash
} from '../topod/host-runtime/topod-runtime-attachments'
import { startBackendRuntimeRpc } from './backend-runtime-rpc-startup'

export async function activateBackendRuntime(
  host: BackendCoreHost,
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  profileShutdown: BackendCoreProfileShutdown,
  setObservabilityCleanup: (close: () => Promise<void>) => void
): Promise<Pick<TopodHandle, 'readiness'>> {
  const { time: timed, report } = createTopodStartupTimingForHost(host.onProgress)
  // Overlap login-shell probing with imports and store startup.
  const loginEnvironment = timed('login-env', adoptWslHostLoginEnvironmentLogged)
  const { ready: daemonStartup } = await prepareBackendDaemon(
    loginEnvironment,
    timed,
    registerCleanup,
    host.helperRuntime?.beforeDaemonSpawn
  )
  // A failed profile open must release a pending cold launch before daemon cleanup waits for it.
  if (host.helperRuntime) {
    registerCleanup(host.helperRuntime.cancel)
  }
  const { attachSharedRuntimeHostPorts, bindSharedRuntimeAgentHooks, createSharedTopoRuntime } =
    await import('./shared-runtime-construction')
  const { createTopodRuntimeRpcServer } = await import('../topod/host-runtime/topod-runtime-rpc')
  const { registerHeadlessPtyRuntime } = await import('../ipc/pty/register-headless-runtime')
  const { getLocalPtyProvider } = await import('../providers/pty/registry')
  const { installTopodObservability } = await import('../topod/diagnostics/topod-observability')
  setObservabilityCleanup(installTopodObservability(host.desktopProfile))
  const { ServeReadinessPublisher } = await import('../server/serve-readiness')
  const { servePublishMode } = await import('../server/serve-pairing-readiness')
  const { markProfileServedByTopoServe } =
    await import('../wsl/host-lifecycle/topo-serve-profile-marker')
  const { buildTopodServeReadiness } = await import('../topod/serve-startup/topod-serve-readiness')
  const { createTopodProfileStateStartup } =
    await import('../topod/profile-state/topod-profile-state-startup')
  const { daemonOwnsFreshPersistentPtys, getDaemonProvider } =
    await import('../daemon/providers/lifecycle/daemon-provider-state')
  const { resolveDaemonSessionScrollbackRows } =
    await import('../daemon/sessions/daemon-session-scrollback-window')
  const { collectTopodHealth } = await import('../topod/diagnostics/topod-health')
  const { agentHookServer } = await import('../agent-hooks/server/agent-hook-server')
  await import('../agent-hooks/installation/managed-agent-hook-controls')
  const { ensureAgentHookBirthProof } =
    await import('../agent-hooks/installation/agent-hook-birth-proof')
  const { applyHookSettings, hookServerSettings, syncHookServerSettingsOnChange } =
    await import('../agent-hooks/installation/agent-hook-host-settings')
  const { bindFirstCliLaunch } =
    await import('../agent-hooks/installation/first-cli-launch-hook-notice')
  const { installHookStatusSessionTabsRepublish } =
    await import('../agent-hooks/runtime/hook-status-session-tabs-republish')
  const { startTopodAgentHookServer, startTopodManagedAgentHooks, stopTopodAgentListeners } =
    await import('../topod/host-runtime/topod-managed-agent-hooks')
  const { AgentStatusObservedPaneIdentities, AgentStatusObservedPaneIdentityCapture } =
    await import('../runtime/terminal/identity/agent-status-observed-pane-identity')

  const { disposeWatcherProcessAndWait } =
    await import('../filesystem/watcher-process/parcel-watcher-process')

  let uninstallHookStatusRepublish = (): void => {}
  let uninstallObservedStatusIdentity = (): void => {}
  // Cleanups run in reverse: RPC, then recovery and watchers, then the final flush; the daemon
  // disconnect, registered above, runs last.
  const clearRuntimeMetadataAtStop = registerRuntimeMetadataCleanup(registerCleanup)
  // Registered early so it runs after every consumer of the orchestration database has stopped: a reclaim
  // commit while one still reads would rebuild its history caches on this thread.
  let returnFreePagesAtStop: (() => Promise<void>) | undefined
  registerCleanup(({ failed }) => (failed ? undefined : returnFreePagesAtStop?.()))
  registerCleanup(() => stopTopodAgentListeners(agentHookServer))
  registerCleanup(() => uninstallHookStatusRepublish())
  registerCleanup(() => uninstallObservedStatusIdentity())
  registerCleanup(profileShutdown.finalize)
  registerCleanup(async ({ reason }) => {
    // Disposal fences subscriptions synchronously. Let chats stop while watcher children exit.
    const results = await Promise.allSettled([
      disposeWatcherProcessAndWait(),
      stopTopodStructuredAgentSessions(reason)
    ])
    const failures = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : []
    )
    if (failures.length === 1) {
      throw failures[0]
    }
    if (failures.length > 1) {
      throw new AggregateError(failures, 'backend_service_cleanup_failed')
    }
  })
  // An update's download, staging and collection must not outlive the host that started them.
  registerCleanup(closeRemoteServerUpdater)
  const { startTopodDesktopPushService } = await import('../topod/host-runtime/topod-desktop-push')

  const runtimeUserDataPath = getAppEnvironment().getPath('userData')
  const { startEventLoopDelayProbe } = await import('../diagnostics/event-loop-delay-probe')
  startEventLoopDelayProbe('topod', runtimeUserDataPath)
  await timed('cli-launcher', () => host.prepareCliLauncher()).catch((error: unknown) => {
    console.warn('[topod] Could not prepare the profile CLI launcher', error)
  })
  const idleExitStartup = beginTopodIdleExit(runtimeUserDataPath)
  const { configureTopodSessionScanner } =
    await import('../topod/host-runtime/topod-session-scanner-idle')
  await configureTopodSessionScanner(runtimeUserDataPath)
  // Initialize sealing before Store load unseals protected settings.
  await timed('secret-store', () => host.prepareSecrets(runtimeUserDataPath))
  const { store: profileStore, authority: profileStateAuthority } = await timed('profile', () =>
    createTopodProfileStateStartup(runtimeUserDataPath, host)
  )
  profileShutdown.store = profileStore
  if (host.desktopProfile) {
    profileStore.parts.scheduling.saveUserChangesAtOnce()
  }
  const updateWslHookSettings =
    host.desktopProfile && process.platform === 'win32'
      ? await (
          await import('./core-desktop-wsl-hook-settings')
        ).prepareDesktopWslHookSettings(profileStore, agentHookServer)
      : undefined
  setGiteaApiBaseUrlResolver(() => profileStore.getSettings().giteaApiBaseUrl)
  await host.prepareFirstRunEducation?.(profileStore, profileStateAuthority)
  await host.helperRuntime?.prepare(profileStore)
  const isDesktop = Boolean(host.desktopProfile)
  await installBackendProviderRoutes(daemonStartup, profileStore, isDesktop)
  const { installTopodUsageService } = await import('../topod/host-runtime/topod-usage-service')
  const usageClients = installTopodUsageService(
    profileStore,
    runtimeUserDataPath,
    registerCleanup,
    host.getUsageTelemetry?.()
  )
  registerCleanup(() => worktreeRemovalLifetime.close())
  await timed('worktree-removals', () => prepareWorktreeRemovalsForStore(profileStore))
  const observedPaneIdentities = new AgentStatusObservedPaneIdentities()
  const observedStatusCapture = new AgentStatusObservedPaneIdentityCapture(observedPaneIdentities)
  uninstallObservedStatusIdentity = observedStatusCapture.subscribe(agentHookServer)
  const { startTopodStats } = await import('../topod/host-runtime/topod-stats')
  const stats = startTopodStats(runtimeUserDataPath, agentHookServer, registerCleanup, profileStore)
  let activeRuntime: Parameters<NonNullable<BackendCoreHost['exposeRuntime']>>[0] | null = null
  // Start the new-profile check before hook server or startup installs can read or write hooks.
  const birthProof = isDesktop ? ensureAgentHookBirthProof(profileStore) : null
  if (birthProof) {
    void birthProof.then(() => applyHookSettings(agentHookServer, profileStore.getSettings()))
  }
  const publishStatus = host.installDesktopAgentStatusPublisher?.(agentHookServer, registerCleanup)
  let desktopHome: CodexRuntimeHomeService | null = null
  await startTopodAgentHookServer(
    agentHookServer,
    {
      ...(isDesktop
        ? hookServerSettings(profileStore.getSettings(), () => activeRuntime)
        : { statusHooksEnabled: isAgentStatusHooksEnabled(profileStore.getSettings()) }),
      env: host.agentHookEnv ?? 'production',
      userDataPath: runtimeUserDataPath,
      endpointNamespace: host.agentHookEndpointNamespace,
      holdIngress: topodCandidateUncommitted()
    },
    isDesktop
  )

  // Reconcile, daemon and runtime all consume this environment.
  await timed('login-env-wait', () => loginEnvironment)
  const managedAgentHooks = startTopodManagedAgentHooks(
    profileStore,
    isDesktop
      ? (updateWslHookSettings ??
          ((updates, settings) =>
            syncHookServerSettingsOnChange(agentHookServer, updates, settings)))
      : (updates, settings) => {
          if ('agentStatusHooksEnabled' in updates) {
            agentHookServer.setStatusHooksEnabled(isAgentStatusHooksEnabled(settings))
          }
        },
    registerCleanup,
    isDesktop ? () => desktopHome : undefined
  )

  // Boots the chat writer during the daemon wait, after login env; restoration consumes this attempt.
  const { installLegacyJournalRetirementRelay } =
    await import('../native-chat/agent-session-journal/legacy-retirement/journal-legacy-retirement-relay')
  registerCleanup(installLegacyJournalRetirementRelay())
  const chatJournal = await startTopodAgentSessionRecordStoreOpen(profileStore)

  // Install the daemon provider before PTY handlers can route their first call.
  await daemonStartup
  if (host.elevatedTerminalRestart && getDaemonProvider()) {
    const { signal, confirm } = host.elevatedTerminalRestart
    await timed('administrator-terminals', async () => {
      const { restartLocalTerminalsAfterElevation } =
        await import('../startup/quit/restart-local-terminals-after-elevation')
      await restartLocalTerminalsAfterElevation(signal, confirm, () =>
        host.onProgress?.('administrator-daemon-start')
      )
    }).catch((error) => console.warn('[daemon] Elevated terminal restart failed:', error))
  }

  // Runtime constructor callbacks use this index only after it is installed.
  let sessionSearch: { apply(settings: AiVaultSearchSettings): void; dispose(): void } | null = null
  const { topodCodexAccountHomes } =
    await import('../topod/account-launch/topod-codex-account-homes')
  const getSettings = () => profileStore.getSettings()
  const codexAccountHomes = topodCodexAccountHomes(getSettings, registerCleanup)

  // Gates open where each phase finishes today; RPC starts after all of them.
  const featureReadiness = installTopodFeatureReadiness()
  const { createTopodAccountServices } =
    await import('../topod/account-launch/topod-account-services')
  const createAccounts = (
    desktopOptions?: Parameters<typeof createTopodAccountServices>[0]['desktopOptions']
  ) =>
    createTopodAccountServices({
      desktopOptions,
      store: profileStore,
      setClaudeStatusLineListener: (listener) =>
        agentHookServer.setClaudeStatusLineListener(listener),
      registerCleanup,
      clientCodexHomes: codexAccountHomes,
      statusBarVisibility: host.statusBarVisibility
    })
  const { accountLaunch, desktopTerminal } = host.desktopProfile
    ? await (
        await import('./desktop-account-startup')
      ).startDesktopAccounts(
        profileStore,
        registerCleanup,
        createAccounts,
        host.desktopTerminal,
        (home) => {
          desktopHome = home
        }
      )
    : { accountLaunch: createAccounts(), desktopTerminal: host.desktopTerminal }
  const { loadAgentSessionClaimSigner } =
    await import('../runtime/agent-session/ownership/agent-session-claim-identity')
  const { createTopodPairedEnvironmentOptions } =
    await import('../topod/host-runtime/topod-paired-environment-options')
  const pairedEnvironments = createTopodPairedEnvironmentOptions(
    host.desktopProfile ? null : { userDataPath: runtimeUserDataPath, store: profileStore },
    host.desktopPairing?.onEnvironmentVerified
  )
  // A headless host runs its connectors and automations from startup.
  await (await import('../runtime/construction/bot-subsystems-slot')).loadBotSubsystems()
  const getAdditionalCodexHomePaths = (): readonly string[] =>
    codexAccountHomes.listSessionHomes().concat(accountLaunch?.listCodexSessionHomes() ?? [])
  const vmServices = isDesktop
    ? await (
        await import('./backend-ephemeral-vm-ipc-registration')
      ).prepareDesktopWorkspaceVms(profileStore, () => runtimeUserDataPath)
    : undefined
  const { runtime } = createSharedTopoRuntime({
    workspaceSleepPlatform: vmServices?.workspaceSleepPlatform,
    store: profileStore,
    stats,
    agentSessionClaimSigner: loadAgentSessionClaimSigner(runtimeUserDataPath, runtimeUserDataPath),
    agentHookServer,
    observedPaneIdentities,
    legacyStructuredSessionTabIds: chatJournal.open.legacySessionTabIds,
    accounts: {
      getAdditionalAiVaultCodexHomePaths: getAdditionalCodexHomePaths,
      ...accountLaunch?.runtimeDeps
    },
    pairedEnvironments: pairedEnvironments.runtimeOptions,
    desktopHost: host.desktopTerminal,
    skillTransactionRecovery: host.startSkillTransactionRecovery?.(),
    // No onPtyStopped: a stopped terminal reports its exit here, which already clears its state.
    ptyHost: {
      canRecoverPersistentLocalPtys: () => getDaemonProvider() !== null,
      areFreshLocalPtysPersistent: () => daemonOwnsFreshPersistentPtys(),
      headlessTerminalScrollbackRows: resolveDaemonSessionScrollbackRows()
    },
    applySessionSearchSettings: (before, after) => {
      const next = changedAiVaultSearchSettings(before, after)
      if (next) {
        sessionSearch?.apply(next)
      }
    }
  })
  activeRuntime = runtime
  if (isDesktop) {
    await vmServices?.wire(runtime)
    profileShutdown.finishDesktopRuntime = () => finishDesktopRuntime(runtime)
    bindFirstCliLaunch({ store: profileStore, sendToPty: runtime.parts.window.sendAgentHookNotice })
  }
  bindTopodStopTerminalAdmission(runtime.parts.ptyHost.terminalUpdateAdmission)
  profileShutdown.paneGrids = runtime.parts.views
  profileShutdown.browserMetadata = runtime.parts.browser
  profileShutdown.paintLedger = runtime.parts.output
  runtime.parts.chats.beginStructuredAgentSessionStartupOpen(
    chatJournal.maintenanceAfter,
    chatJournal.open
  )
  const { relay, topoAccount } = await attachTopodRuntimeServices({
    host,
    runtime,
    store: profileStore,
    userDataPath: runtimeUserDataPath,
    registerCleanup,
    attachAccounts: () => accountLaunch?.attachToRuntime(runtime)
  })
  // Restore prior desktop-pushed account selection before automations or CLI launches.
  const { restoreTopodHostAccountLaunchEnv } =
    await import('../topod/account-launch/topod-host-account-launch-env-store')
  restoreTopodHostAccountLaunchEnv(runtime.parts.host.accounts, runtimeUserDataPath)
  featureReadiness.open('accounts')
  sessionSearch = await startTopodHostSearchAndModels(profileStore, runtimeUserDataPath)
  featureReadiness.open('sessionSearch')
  await repairTopodDuplicatePtyPanes(profileStore, runtime)

  // Status changes must republish session.tabs to paired clients.
  uninstallHookStatusRepublish = installHookStatusSessionTabsRepublish(
    agentHookServer,
    () => runtime.parts.tabs
  )
  registerCleanup(runtime.attachAgentStatusStore(agentHookServer))
  publishStatus?.(runtime)

  // Headless registration threads Store into persistence; account homes prefer client then host selection.
  // WSL has no host selection and keeps the desktop-prepared environment.
  await registerHeadlessPtyRuntime(
    runtime,
    async (target, launchEnv, context) =>
      (await codexAccountHomes.selectLaunchHome(target, launchEnv, context)) ??
      (accountLaunch ? accountLaunch.prepareCodexHome(target, launchEnv, context) : null),
    getSettings,
    accountLaunch?.prepareClaudeAuth,
    profileStore,
    accountLaunch?.prepareCodexSessionResume,
    desktopTerminal,
    isDesktop ? { trustSavedRows: !host.windowRestoresTerminals } : undefined
  )

  // Recover browser/orchestration authority before clients attach to the runtime graph.
  attachSharedRuntimeHostPorts(runtime, { desktopHost: host.desktopTerminal })

  await restoreTopodTerminalAuthority(
    runtime,
    timed,
    featureReadiness,
    getLocalPtyProvider,
    host.windowRestoresTerminals,
    desktopStatusSweep(isDesktop, runtime, profileStore)
  )

  registerTopodRuntimeShutdownSteps(runtime, profileStore, registerCleanup)
  returnFreePagesAtStop = () => maintainTopodOrchestrationDbAtQuit(runtime)
  // Replay startup statuses even when the window will restore terminal identities later.
  const hooks = bindSharedRuntimeAgentHooks(
    runtime,
    agentHookServer,
    observedPaneIdentities,
    observedStatusCapture
  )
  registerCleanup(hooks)
  await publishTopodRuntimeGraph(runtime, {
    permanentHeadless: !host.desktopTerminal,
    windowRestoresTerminals: host.windowRestoresTerminals
  })

  const connector = await installTopodConnectorHost(
    runtime,
    profileStore,
    pairedEnvironments.sharedHosts,
    registerCleanup,
    host.desktopProfile ? 'desktop' : 'serve'
  )

  const bindHost = host.desktopProfile ? null : resolveTopodBindHost(host.options.bind)
  const rpc = createTopodRuntimeRpcServer(runtime, runtimeUserDataPath, host.options, bindHost)
  host.installMobileListeners?.(rpc)
  pairedEnvironments.bindRpc(rpc)
  host.desktopPairing?.bindDesktopPairing(runtime, profileStore, rpc)
  runtime.parts.tabs.setAgentSenderPeerKey(() => rpc.getE2EEPublicKey())
  const callPluginDesktop = host.callPluginDesktop
  const plugins = callPluginDesktop
    ? await import('./backend-plugins-ipc-registration')
        .then(({ startBackendPlugins }) =>
          startBackendPlugins(
            runtime,
            profileStore,
            registerCleanup,
            callPluginDesktop,
            host.pluginShortcuts
          )
        )
        .catch((error: unknown) => {
          console.warn('[plugins] failed to start plugins:', error)
          void callPluginDesktop({
            kind: 'snapshot',
            snapshot: { approved: [], blocked: [], commands: [], runnable: [], languages: [] }
          }).catch(() => {})
          return undefined
        })
    : undefined
  // Stop RPC before cleanup can tear down writers and runtime state.
  registerCleanup(() => rpc.stop())
  clearRuntimeMetadataAtStop(runtimeUserDataPath, runtime.parts.host.getRuntimeId())
  if (host.startDesktopConnections) {
    await host.startDesktopConnections(runtime, profileStore, connector.lifetime)
  }
  if (host.hasSavedTabWindows) {
    runtime.parts.window.windowOwnership.expectInitialRestore()
  }
  await timed('rpc', () => startBackendRuntimeRpc(rpc, host.onRuntimeRpcStartFailure))
  // Nothing below may reach a client until a candidate's supervisor has durably committed it.
  const collectHealth = await commitTopodCandidateWithHealth(
    () =>
      collectTopodHealth(
        getAppEnvironment().getVersion(),
        profileStateAuthority,
        idleExitStartup.previousIdleStop
      ),
    () => ({
      pid: process.pid,
      runtimeId: runtime.parts.host.getRuntimeId(),
      boundEndpoint: rpc.getWebSocketEndpoint()
    })
  )
  rpc.openCommittedAdmission()
  await agentHookServer.openHeldIngress()
  if (!isDesktop) {
    // After the held spool drained, so replayed rows of terminals lost with the old host retire too.
    void recoverRestoredTerminals(
      runtime,
      profileStore,
      agentHookServer,
      getDaemonProvider()
    ).catch((error) =>
      console.warn('[agent-hooks] restored-status dead-terminal sweep failed:', error)
    )
  }
  worktreeRemovalLifetime.resume(() => runtime.parts.workspaces.finishInterruptedWorktreeRemovals())
  sweepTopodWorktreeTrash(profileStore, worktreeRemovalLifetime.signal)
  const { automations } = startTopodSchedulers(
    runtime,
    profileStore,
    usageClients,
    registerCleanup,
    host
  )
  connector.connect()
  relay.start(rpc, host.relayNetwork?.(), host.publishRelayStatus)
  startTopodDesktopPushService(runtime, rpc, host.desktopPairing?.executionHostPushCoverage)
  if (bindHost !== null) {
    console.error(`[topod] ${describeTopodBindExposure(bindHost)}`)
  }

  const readiness = await buildTopodServeReadiness({
    options: host.options,
    host: runtime.parts.host,
    rpc,
    collectHealth
  })

  await new ServeReadinessPublisher().publish(readiness, servePublishMode(host.options))
  if (host.startedByTopoServe) {
    await markProfileServedByTopoServe(runtimeUserDataPath)
  }
  // Background chat-journal maintenance, CI-line watches and runtime release reclaim start once this host is serving.
  chatJournal.serving(runtime)
  await startTopodManagedRuntimeReleases(runtime)
  report()
  managedAgentHooks.readinessPublished()

  await idleExitStartup.start({
    rpc,
    agentStates: () => agentHookServer.getStatusSnapshot(),
    hasStagedMigration: () =>
      profileStore.parts.topodCatalogImports.hasStagedTopodMigrationCatalog(),
    automationsBusy: () => topodSchedulersKeepHostBusy(runtime, profileStore),
    emulatorsBusy: async () =>
      (await runtime.parts.browser.getEmulatorBridge()?.hasLiveManagedSessions()) ?? false,
    registerCleanup
  })
  const { startTopodUpdateSchedule } =
    await import('../topod/host-runtime/topod-update-schedule-host')
  startTopodUpdateSchedule(runtime, profileStore, () => agentHookServer.getStatusSnapshot())
  host.exposeRuntime?.(runtime, profileStore, {
    topoAccount,
    stats,
    automations,
    getAdditionalCodexHomePaths,
    fenceCloudForRelaunch: () => {
      stopQuitService('connector', connector.fence)
      stopQuitService('phone relay', relay.stop)
    },
    plugins,
    codexRuntimeHome: accountLaunch?.codexRuntimeHome ?? null,
    accountServices: accountLaunch?.services ?? null,
    rpc
  })
  return { readiness }
}
