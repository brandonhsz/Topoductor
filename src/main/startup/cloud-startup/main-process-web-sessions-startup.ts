import { app } from 'electron'
import { findBundledWebClientRoot } from '../../../shared/web-client/bundled-web-client-root'
import type { CloudWebSessionHost } from '../../cloud-web-sessions/cloud-web-session-host'
import { setCloudWebSessionHost } from '../../cloud-web-sessions/cloud-web-session-registry'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import type { TopoRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { getProfileUserDataPath } from '../../topo-profiles/profile-storage-paths'
import { mainProcessState as state } from '../main-process-state'

let webSessions: CloudWebSessionHost | null = null

/** Topo Cloud's temporary browser sessions on the desktop or Electron `topo serve`; idle until enabled. */
export function startMainProcessCloudWebSessions(runtimeRpc: TopoRuntimeRpcServer): void {
  const runtime = state.core.runtime
  const store = state.store
  if (webSessions || !runtime || !store || state.isQuitting) {
    return
  }
  void import('../../cloud-web-sessions/cloud-web-session-install')
    .then(async ({ installCloudWebSessions }) => {
      const { ensurePrivateFolderWorkspace } =
        await import('../../cloud-web-sessions/private-folder/private-folder-workspace')
      if (webSessions || state.isQuitting) {
        return
      }
      webSessions = installCloudWebSessions({
        rpcServer: runtimeRpc,
        settings: store,
        machineName: () => runtime.parts.host.readMachineName(),
        profileUserDataPath: getProfileUserDataPath(),
        pairingUserDataPath: getCanonicalUserDataPath(),
        hasWebClient: findBundledWebClientRoot(app.getAppPath()) !== undefined,
        repos: () => runtime.parts.catalog.listVisibleRepos(),
        onRepoViewChanged: () => runtime.parts.events.emitClientEvent({ type: 'reposChanged' }),
        privateFolderWorkspace: (folder) => ensurePrivateFolderWorkspace(runtime, folder)
      })
      setCloudWebSessionHost(webSessions)
    })
    .catch((error: unknown) => {
      console.warn('[cloud-web-sessions] startup unavailable:', error)
    })
}

/** Quit: tunnels close and the session links are revoked before teardown. */
export function stopMainProcessCloudWebSessions(): void {
  void webSessions?.stop()
  webSessions = null
  setCloudWebSessionHost(null)
}
