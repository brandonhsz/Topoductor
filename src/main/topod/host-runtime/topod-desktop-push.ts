import process from 'node:process'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { ExecutionHostPushCoverage } from '../../runtime/push/push-burst-slots'
import { DesktopPushService } from '../../runtime/push/desktop-push-service'
import { resolvePushGatewayOrigin } from '../../runtime/push/push-gateway-origin'
import { accountWebPushForProfile } from '../../runtime/push/account-web-push-cloud'
import { getProfileUserDataPath } from '../../topo-profiles/profile-storage-paths'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import type { TopoRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'

/** Phones register push tokens with this host, and its Topo account adds browsers; stops when topod quits. */
export function startTopodDesktopPushService(
  runtime: TopoRuntimeService,
  runtimeRpc: TopoRuntimeRpcServer,
  coverage?: ExecutionHostPushCoverage
): void {
  const pushService = DesktopPushService.create({
    runtime,
    runtimeRpc,
    coverage,
    gatewayUrl: resolvePushGatewayOrigin(process.env, getAppEnvironment().isPackaged()),
    accountWebPush: accountWebPushForProfile(getProfileUserDataPath())
  })
  pushService?.start()
  getAppEnvironment().onWillQuit(() => pushService?.stop())
}
