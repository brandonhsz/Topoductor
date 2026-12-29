import { ipcMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import {
  registerManagedServerActions,
  type ManagedServerActions
} from '../../runtime/hosts/management/managed-server-actions-registry'
import { registerManagedHostAgentHookStatusReader } from '../../runtime/hosts/management/managed-host-agent-hook-status-registry'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'
import { clearPublishedManagedServer } from '../../ssh/application/ssh-renderer-broadcast'
import { registerPairedRuntimeBrowserNextTabPlacement } from '../../browser/client-hosts/lifecycle/paired-runtime-browser-client-host-state'

export type LazyRuntimeEnvironmentHandlersOptions = {
  store: Store
  getUserDataPath: () => string
  invalidateTransport: (environmentId: string) => Promise<void>
}

function createLazyManagedServerActions(
  options: LazyRuntimeEnvironmentHandlersOptions
): ManagedServerActions {
  let cached: Promise<ManagedServerActions> | null = null
  const load = (): Promise<ManagedServerActions> => {
    if (!cached) {
      cached = Promise.all([
        import('../../runtime/environments/managed-topod/managed-topod-actions'),
        import('../../runtime/environments/managed-topod/runtime-environment-managed-tunnel')
      ])
        .then(([{ createManagedTopodActions }, { clearManagedServerNotes }]) =>
          createManagedTopodActions({
            getUserDataPath: options.getUserDataPath,
            getActiveEnvironmentId: () => options.store.getSettings().activeRuntimeEnvironmentId,
            invalidateTransport: options.invalidateTransport,
            clearHostServerStatus: clearPublishedManagedServer,
            clearHostServerNotes: clearManagedServerNotes,
            store: options.store
          })
        )
        .catch((error) => {
          cached = null
          throw error
        })
    }
    return cached
  }
  return {
    status: async (selector, options) => (await load()).status(selector, options),
    update: async (selector, force, pastLiveTerminals, endInProcessTerminals) =>
      (await load()).update(selector, force, pastLiveTerminals, endInProcessTerminals),
    rollback: async (selector) => (await load()).rollback(selector),
    recover: async (selector, acceptChangedState) =>
      (await load()).recover(selector, acceptChangedState),
    stop: async (selector) => (await load()).stop(selector),
    cancelStop: async (selector) => (await load()).cancelStop(selector),
    forget: async (selector) => (await load()).forget(selector),
    forgetRedundant: async (selector) => (await load()).forgetRedundant(selector)
  }
}

export function registerLazyRuntimeEnvironmentHandlers(
  options: LazyRuntimeEnvironmentHandlersOptions
): void {
  const { store, getUserDataPath, invalidateTransport } = options

  registerPairedRuntimeBrowserNextTabPlacement(async (environmentId) => {
    const { prepareRuntimeEnvironmentBrowserPlacement, lastKnownServerCanStream } =
      await import('../../runtime/environments/browser-hosting/runtime-environment-browser-placement')
    const enabled = store.getSettings().browserClientHostedRemoteEnabled !== false
    return prepareRuntimeEnvironmentBrowserPlacement(getUserDataPath(), {
      selector: environmentId,
      preference: 'auto',
      enabled,
      requireStatus: true
    }).catch((error) => {
      if (!enabled && lastKnownServerCanStream(environmentId)) {
        return { kind: 'server' }
      }
      throw error
    })
  })

  registerLazyIpcHandleGroup(
    [
      'runtimeEnvironments:prepareBrowserClientHostPlacement',
      'runtimeEnvironments:browserClientHostViewer'
    ],
    async (ipc) => {
      const { registerRuntimeEnvironmentBrowserClientHostHandler } =
        await import('./browser-hosting/runtime-environment-browser-client-host-handler')
      registerRuntimeEnvironmentBrowserClientHostHandler(
        {
          getUserDataPath,
          getSettings: () => store.getSettings()
        },
        ipc
      )
    }
  )

  ipcMain.removeHandler('runtimeEnvironments:retryConnectionsNow')
  registerLazyIpcHandleGroup(['runtimeEnvironments:retryConnectionsNow'], async (ipc) => {
    const { registerRuntimeEnvironmentRecoveryHandler } =
      await import('./connectivity/runtime-environment-recovery-handler')
    registerRuntimeEnvironmentRecoveryHandler(ipc)
  })

  registerLazyIpcHandleGroup(['runtimeEnvironments:repairFromPairingCode'], async (ipc) => {
    const { registerRuntimeEnvironmentRepairHandler } =
      await import('./pairing/runtime-environment-repair-handler')
    registerRuntimeEnvironmentRepairHandler({ getUserDataPath, invalidateTransport }, ipc)
  })

  registerLazyIpcHandleGroup(
    ['runtimeEnvironments:linkSshAccess', 'runtimeEnvironments:unlinkSshAccess'],
    async (ipc) => {
      const { registerRuntimeSshAccessHandlers } =
        await import('./connectivity/runtime-ssh-access-handlers')
      registerRuntimeSshAccessHandlers({ getUserDataPath, invalidateTransport }, ipc)
    }
  )

  registerLazyIpcHandleGroup(
    ['runtimeEnvironments:deployTopod', 'runtimeEnvironments:getTopodStatus'],
    async (ipc) => {
      const { registerTopodRuntimeLifecycleHandlers } =
        await import('./managed-topod/topod-runtime-lifecycle-handlers')
      registerTopodRuntimeLifecycleHandlers({ getUserDataPath }, ipc)
    }
  )

  registerLazyIpcHandleGroup(
    [
      'runtimeEnvironments:convertSshHostToManagedTopod',
      'runtimeEnvironments:listPendingTopodMigrations'
    ],
    async (ipc) => {
      const { registerTopodRuntimeConversionHandlers } =
        await import('./managed-topod/topod-runtime-conversion-handlers')
      registerTopodRuntimeConversionHandlers(getUserDataPath, ipc)
    }
  )

  registerLazyIpcHandleGroup(
    [
      'runtimeEnvironments:previewTopodDeltaMove',
      'runtimeEnvironments:moveTopodDelta',
      'runtimeEnvironments:keepTopodServerVersion'
    ],
    async (ipc) => {
      const { registerTopodDeltaMoveHandlers } =
        await import('./managed-topod/topod-delta-move-handlers')
      registerTopodDeltaMoveHandlers(getUserDataPath, ipc)
    }
  )

  registerLazyIpcHandleGroup(['runtimeEnvironments:allowTopodMoveLeavingBehind'], async (ipc) => {
    const { registerTopodLeaveBehindHandlers } =
      await import('./managed-topod/topod-leave-behind-handlers')
    registerTopodLeaveBehindHandlers(ipc)
  })

  // CLI runtime RPC uses managedServer actions even before any desktop maintenance IPC fires.
  registerManagedServerActions(createLazyManagedServerActions(options))
  registerManagedHostAgentHookStatusReader(async () => {
    const { readManagedHostAgentHookStatuses } =
      await import('../../runtime/environments/managed-topod/managed-host-agent-hook-status')
    return readManagedHostAgentHookStatuses(getUserDataPath)
  })
  registerLazyIpcHandleGroup(
    [
      'runtimeEnvironments:updateTopod',
      'runtimeEnvironments:rollbackTopod',
      'runtimeEnvironments:recoverTopod',
      'runtimeEnvironments:restartTopod',
      'runtimeEnvironments:reclaimTopodStaleLock',
      'runtimeEnvironments:stopTopod',
      'runtimeEnvironments:cancelTopodStop',
      'runtimeEnvironments:forgetTopod'
    ],
    async (ipc) => {
      const [{ registerTopodRuntimeMaintenanceHandlers }, { clearManagedServerNotes }] =
        await Promise.all([
          import('./managed-topod/topod-runtime-maintenance-handlers'),
          import('../../runtime/environments/managed-topod/runtime-environment-managed-tunnel')
        ])
      registerTopodRuntimeMaintenanceHandlers(
        {
          getUserDataPath,
          getActiveEnvironmentId: () => store.getSettings().activeRuntimeEnvironmentId,
          invalidateTransport,
          clearHostServerStatus: clearPublishedManagedServer,
          clearHostServerNotes: clearManagedServerNotes,
          store
        },
        ipc
      )
    }
  )
}
