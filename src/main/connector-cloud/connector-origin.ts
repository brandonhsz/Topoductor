import { cleanCloudServiceOrigin } from '../../shared/network/cloud-service-url'
import { buildTopoConnectorUrl } from '../../shared/network/topo-cloud-build-urls'

// The connector's canonical host. connector.onorca.dev still serves the same service, so released
// desktops that default to it keep working.
export const DEFAULT_CONNECTOR_ORIGIN = 'https://connector.orca.dev'

export function resolveConnectorOrigin(
  env: NodeJS.ProcessEnv,
  packaged: boolean,
  buildConnectorUrl: string | null = buildTopoConnectorUrl()
): string {
  return (
    cleanCloudServiceOrigin(env.TOPO_CONNECTOR_URL, !packaged) ??
    cleanCloudServiceOrigin(buildConnectorUrl ?? undefined, false) ??
    DEFAULT_CONNECTOR_ORIGIN
  )
}
