import type { Store } from '../persistence/loading-store/store'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import type { TopoRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import { providePairedDesktopComputerName } from '../runtime/environments/connections/paired-desktop-account-declaration'
import {
  createRuntimeEnvironmentMobileRelayHosts,
  retireMobileDesktopRelayEnvironment
} from '../runtime/environments/mobile-relay/runtime-environment-mobile-relay-hosts'
import { setSavedServerDesktopRetirement } from '../runtime/environments/saved-runtime-environments'
import { onRuntimeEnvironmentStatusPublished } from '../runtime/environments/status/runtime-environment-status-owner'
import { trackRuntimeEnvironmentVerifiedTransitions } from '../runtime/environments/status/runtime-environment-verified-transitions'

export { executionHostPushCoverage } from '../notifications/execution-host-push-coverage'

export function onEnvironmentVerified(listener: (environmentId: string) => void): () => void {
  return onRuntimeEnvironmentStatusPublished(trackRuntimeEnvironmentVerifiedTransitions(listener))
}

export function bindDesktopPairing(
  runtime: TopoRuntimeService,
  store: Store,
  rpc: TopoRuntimeRpcServer
): void {
  providePairedDesktopComputerName(() => runtime.parts.host.readMachineName())
  setSavedServerDesktopRetirement({ retireMobileDesktopRelayEnvironment })
  rpc.setMobileDesktopRelayHosts(createRuntimeEnvironmentMobileRelayHosts(() => store))
}
