import { getAppEnvironment } from '#shared/app-lifecycle/app-environment'
import { desktopRuntimeRpcOptions } from '../../runtime/rpc/server/desktop-runtime-rpc-options'
import { TopoRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { TopoRuntimeService } from '../../runtime/topo-runtime'
import type { TopodOptions } from '../serve-startup/topod-start-contract'
import { topodCandidateUncommitted } from '../host-lifecycle/topod-supervisor-channel'
import { resolveTopodWebClientRoot } from '../serve-startup/topod-command-arguments'
import {
  clearDesktopRuntimeFallbackPort,
  topodWsPortOptions
} from '../serve-startup/topod-ws-port-policy'

export function createTopodRuntimeRpcServer(
  runtime: TopoRuntimeService,
  userDataPath: string,
  options: TopodOptions,
  bindHost: string | null,
  onRemoteRuntimeClientReady?: () => void
): TopoRuntimeRpcServer {
  if (bindHost === null) {
    const app = getAppEnvironment()
    return new TopoRuntimeRpcServer({
      runtime,
      userDataPath,
      ...desktopRuntimeRpcOptions(app.isPackaged(), app.getAppPath(), process.env)
    })
  }
  clearDesktopRuntimeFallbackPort(userDataPath)
  return new TopoRuntimeRpcServer({
    runtime,
    userDataPath,
    enableWebSocket: true,
    fenceUntilCommitted: topodCandidateUncommitted(),
    // Pin operator exposure across restarts; pairing must not silently widen a loopback bind.
    pinnedBindHost: bindHost,
    onRemoteRuntimeClientReady: onRemoteRuntimeClientReady && {
      notify: onRemoteRuntimeClientReady,
      includeForwardedPairings: Boolean(options.pairingAddress)
    },
    serveNetworkSources: {
      allowPublic: options.allowPublic === true,
      refusePublic: options.refusePublic === true,
      pairingAddress: options.pairingAddress ?? null
    },
    webClientRoot: resolveTopodWebClientRoot(options.webClientRoot),
    ...topodWsPortOptions(options.port)
  })
}
