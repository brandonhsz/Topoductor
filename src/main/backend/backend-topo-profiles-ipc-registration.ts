import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-group'
import { registerTopoProfileHandlers } from '../ipc/profiles/topo-profiles'
import {
  broadcastTopoProfileAuthStatusChanged,
  broadcastTopoProfileSignInProgressChanged
} from '../ipc/profiles/topo-profile-auth-status-broadcast'
import { getTopoCloudSignInProgress } from '../topo-profiles/cloud-auth/profile-cloud-sign-in-progress'
import type { TopoAccountService } from '../topo-profiles/topo-account-service'
import { resolveBackendSenderWindow } from './backend-core-ipc-host'

export function registerBackendTopoProfilesIpcHandlers(options: {
  registrar: IpcHandleRegistrar
  services: { topoAccount: TopoAccountService }
}): () => void {
  const dispose = registerTopoProfileHandlers(
    options.registrar,
    options.services.topoAccount,
    (event) => resolveBackendSenderWindow(event.sender) !== null
  )
  // Replacement backends must clear the previous browser wait in surviving windows.
  broadcastTopoProfileAuthStatusChanged()
  broadcastTopoProfileSignInProgressChanged(getTopoCloudSignInProgress())
  return dispose
}
