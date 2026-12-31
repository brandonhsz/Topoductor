import { findBundledWebClientRoot } from '#shared/web-client/bundled-web-client-root'
import type { TopoRuntimeRpcServerOptions } from './runtime-rpc-pairing-types'

export function desktopRuntimeRpcOptions(
  isPackaged: boolean,
  appPath: string,
  env: NodeJS.ProcessEnv
): Pick<
  TopoRuntimeRpcServerOptions,
  'enableWebSocket' | 'exposeNetworkByDefault' | 'wsPort' | 'webClientRoot'
> {
  // Use OS-assigned ports for concurrent E2E Electron instances to avoid EADDRINUSE.
  const isE2E = Boolean(env.TOPO_E2E_USER_DATA_DIR)
  const requestedE2EWsPort = env.TOPO_E2E_RUNTIME_WS_PORT
  const e2eWsPort = requestedE2EWsPort === undefined ? 0 : Number(requestedE2EWsPort)
  if (isE2E && (!Number.isInteger(e2eWsPort) || e2eWsPort < 0 || e2eWsPort > 65_535)) {
    throw new Error(`Invalid TOPO_E2E_RUNTIME_WS_PORT value: ${requestedE2EWsPort}`)
  }
  // STA-1511: separate dev port from packaged Topo so pairing/repro URLs do not fall back unpredictably.
  const devWsPort = !isPackaged && !isE2E ? 6769 : undefined
  return {
    enableWebSocket: true,
    // Desktop stays on loopback until network pairing. E2E needs harness-wide access.
    exposeNetworkByDefault: isE2E,
    wsPort: isE2E ? e2eWsPort : devWsPort,
    webClientRoot: findBundledWebClientRoot(appPath)
  }
}
