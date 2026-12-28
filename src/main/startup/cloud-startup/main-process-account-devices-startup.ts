import { app } from 'electron'
import type { AccountDeviceSync } from '../../account-devices/account-device-sync'
import type { BotMirrorService } from '../../bot-mirror/bot-mirror-service'
import { setBotMirrorService } from '../../bot-mirror/bot-mirror-installed'
import type { TopoRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { getProfileUserDataPath } from '../../topo-profiles/profile-storage-paths'
import { mainProcessState as state } from '../main-process-state'

let accountDevices: AccountDeviceSync | null = null
let botMirror: BotMirrorService | null = null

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
  // Loaded on demand: the saved-server plumbing pulls in desktop-core modules that the serve-mode
  // backend boot chunk must not contain (main-chunk-budget-guard).
  void Promise.all([
    import('../../account-devices/account-device-install'),
    import('../../runtime/environments/saved-runtime-environments'),
    import('../../bot-mirror/bot-mirror-install')
  ])
    .then(
      ([
        { installAccountDevices },
        { invalidateRuntimeEnvironmentTransport },
        { installBotMirror }
      ]) => {
        if (accountDevices || state.isQuitting) {
          return
        }
        accountDevices = installAccountDevices({
          kind,
          rpcServer: runtimeRpc,
          machineName: () => runtime.parts.host.readMachineName(),
          profileUserDataPath: getProfileUserDataPath(),
          environmentsUserDataPath: () => app.getPath('userData'),
          store,
          invalidateTransport: invalidateRuntimeEnvironmentTransport
        })
        if (accountDevices) {
          botMirror = installBotMirror({
            runtime,
            devices: accountDevices,
            profileUserDataPath: getProfileUserDataPath(),
            machineName: () => runtime.parts.host.readMachineName()
          })
        }
      }
    )
    .catch((error: unknown) => {
      console.warn('[account-devices] startup unavailable:', error)
    })
}

export function stopMainProcessAccountDevices(): void {
  botMirror?.stop()
  botMirror = null
  setBotMirrorService(null)
  accountDevices?.stop()
  accountDevices = null
}
