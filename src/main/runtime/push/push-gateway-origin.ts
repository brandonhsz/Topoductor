import { cleanCloudServiceOrigin } from '../../../shared/network/cloud-service-url'
import { resolveTopoCloudOrigin } from '../../../shared/network/topo-cloud-build-urls'

// Substituted by electron.vite.config.ts; undeclared in builds that never bake it.
declare const TOPO_PUSH_GATEWAY_URL: string | null | undefined

function buildPushGatewayUrl(): string | null {
  return typeof TOPO_PUSH_GATEWAY_URL === 'string' && TOPO_PUSH_GATEWAY_URL
    ? TOPO_PUSH_GATEWAY_URL
    : null
}

// Why Topo Cloud by default: it refuses push until a gateway with APNs/FCM/VAPID keys exists.
export function resolvePushGatewayOrigin(
  env: NodeJS.ProcessEnv,
  packaged: boolean,
  buildGatewayUrl: string | null = buildPushGatewayUrl()
): string {
  return (
    cleanCloudServiceOrigin(env.TOPO_PUSH_GATEWAY_URL, !packaged) ??
    cleanCloudServiceOrigin(buildGatewayUrl ?? undefined, false) ??
    resolveTopoCloudOrigin(env, packaged)
  )
}
