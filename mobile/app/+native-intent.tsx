// usePairingLinks owns a connect trip's "Open Topo" return, every topo://bot link and topo://push-open; app/ has no route
// for either, so Expo Router would land on Unmatched Route after usePairingLinks already went Home.
import { parseBotLinkTarget } from '../src/bots/links/bot-link-target'
import { isConnectorReturnLink } from '../src/bots/connectors/connector-return-link'
import { isWebPushOpenPath } from '../src/notifications/navigation/web-push-open-link'

export function redirectSystemPath({ path }: { path: string | null }): string | null {
  return path !== null &&
    (isConnectorReturnLink(path) || parseBotLinkTarget(path) !== null || isWebPushOpenPath(path))
    ? null
    : path
}
