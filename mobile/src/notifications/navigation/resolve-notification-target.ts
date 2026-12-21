// One host-catalog lookup turns any notification payload into where a tap should land.
import { loadHostCatalog } from '../../host-catalog/host-store'
import { pushNotificationRouteData } from '../foreground-delivery/push-receive'
import {
  getNotificationNavigationTarget,
  type NotificationNavigationTarget
} from './notification-routing'

/** `remote` marks gateway payloads, which name hosts only by key fingerprint. */
export async function resolveNotificationTarget(
  data: unknown,
  remote: boolean
): Promise<NotificationNavigationTarget | null> {
  const hosts = await loadHostCatalog().catch(() => null)
  // Gateway pushes identify hosts by key fingerprint; without catalog resolution, never fall back to their raw hostId.
  const routeData = pushNotificationRouteData(data, hosts ?? [], remote)
  return getNotificationNavigationTarget(routeData, {
    knownHostIds: hosts ? new Set(hosts.map((host) => host.id)) : undefined,
    credentialStatusByHostId: hosts
      ? new Map(hosts.map((host) => [host.id, host.credentialStatus]))
      : undefined
  })
}
