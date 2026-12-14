import { cleanCloudServiceOrigin } from '../../shared/network/cloud-service-url'
import {
  buildTopoConnectorUrl,
  DEFAULT_TOPO_CLOUD_ORIGIN
} from '../../shared/network/topo-cloud-build-urls'

// Not Orca's connector.orca.dev: its GitHub/Slack/Linear apps are Orca's (GitHub showed "Authorize orca-bots").
export const DEFAULT_CONNECTOR_ORIGIN = DEFAULT_TOPO_CLOUD_ORIGIN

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
