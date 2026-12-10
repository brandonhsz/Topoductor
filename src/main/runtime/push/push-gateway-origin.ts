import { cleanCloudServiceOrigin } from '../../../shared/network/cloud-service-url'
import { resolveTopoCloudOrigin } from '../../../shared/network/topo-cloud-build-urls'

// Why Topo Cloud by default: it refuses push until a gateway with APNs/FCM keys exists (TOPO_PUSH_GATEWAY_URL).
export function resolvePushGatewayOrigin(env: NodeJS.ProcessEnv, packaged: boolean): string {
  return (
    cleanCloudServiceOrigin(env.TOPO_PUSH_GATEWAY_URL, !packaged) ??
    resolveTopoCloudOrigin(env, packaged)
  )
}
