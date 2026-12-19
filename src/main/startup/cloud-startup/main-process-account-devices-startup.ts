import { app } from 'electron'
import type { AccountDeviceSync } from '../../account-devices/account-device-sync'
import { invalidateRuntimeEnvironmentTransport } from '../../ipc/runtime-environments/runtime-environments'
import type { TopoRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { getProfileUserDataPath } from '../../topo-profiles/profile-storage-paths'
import { mainProcessState as state } from '../main-process-state'

let accountDevices: AccountDeviceSync | null = null

/** Links this device with every other one signed in to its Topo account; idle while signed out. */
export function startMainProcessAccountDevices(
  runtimeRpc: TopoRuntimeRpcServer,
  kind: 'desktop' | 'server'
): void {
  const runtime = state.core.runtime
  const store = state.store
  if (accountDevices || !runtime || !store || state.isQuitting) {
    return
  }
  void import('../../account-devices/account-device-install')
    .then(({ installAccountDevices }) => {
      if (accountDevices || state.isQuitting) {
        return
      }
      accountDevices = installAccountDevices({
        kind,
        rpcServer: runtimeRpc,
        machineName: () => runtime.readMachineName(),
        profileUserDataPath: getProfileUserDataPath(),
        environmentsUserDataPath: () => app.getPath('userData'),
        store,
        invalidateTransport: invalidateRuntimeEnvironmentTransport
      })
    })
    .catch((error: unknown) => {
      console.warn('[account-devices] startup unavailable:', error)
    })
}

export function stopMainProcessAccountDevices(): void {
  accountDevices?.stop()
  accountDevices = null
}
