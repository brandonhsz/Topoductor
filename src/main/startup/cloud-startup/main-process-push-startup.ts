import { getTopoPushGatewayUrl } from '../../topo-profiles/cloud-auth/profile-cloud-auth-config'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import type { TopoRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { mainProcessState as state } from '../main-process-state'
import { getProfileUserDataPath } from '../../topo-profiles/profile-storage-paths'
import { errorMessage } from '../../../shared/errors/error-message'

// Push authenticates by host keypair, so accountless hosts must register phones too; shared startup state supplies the runtime in both modes.
export function startDesktopPushService(runtimeRpc: TopoRuntimeRpcServer): void {
  const runtime: TopoRuntimeService | null = state.core.runtime
  if (!runtime) {
    console.warn('[push] Background push startup skipped: runtime not started')
    return
  }
  void Promise.all([
    import('../../runtime/push/desktop-push-service'),
    import('../../notifications/execution-host-push-coverage'),
    import('../../runtime/push/account-web-push-cloud')
  ])
    .then(
      ([{ DesktopPushService }, { executionHostPushCoverage }, { accountWebPushForProfile }]) => {
        if (state.isQuitting || state.core.runtime !== runtime) {
          return
        }
        const pushService = DesktopPushService.create({
          runtime,
          runtimeRpc,
          gatewayUrl: getTopoPushGatewayUrl(),
          coverage: executionHostPushCoverage,
          accountWebPush: accountWebPushForProfile(getProfileUserDataPath())
        })
        pushService?.start()
        state.core.desktopPushService = pushService
      }
    )
    .catch((error) => {
      console.warn('[push] Background push startup unavailable:', errorMessage(error))
    })
}
