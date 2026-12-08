import type { TopoCloudAuthConfig } from '../../topo-profiles/cloud-auth/profile-cloud-auth-config'
import type { E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import { readRelayAuthContext } from './authentication/relay-auth-context'
import { exchangeRelayHostKeyAuthorization } from './relay-host-key-authorization'
import { exchangeRelayAuthorization } from './director/relay-http-client'
import { RelaySessionBroker } from './session-lifecycle/relay-session-broker'
import { RelayTokenOnDemand } from './relay-token-on-demand'

/** Relay JWTs for Claude artifact uploads: the live broker's, else one minted with this host's
 *  relay auth when no phone keeps a broker live. Null once the relay service stops. */
export function createRelayArtifactStoreToken(
  options: { authConfig: TopoCloudAuthConfig; userDataPath: string },
  keypair: E2EEKeypair,
  relay: { activeBroker: () => unknown; isStopped: () => boolean }
): () => Promise<string | null> {
  const { authConfig, userDataPath } = options
  const onDemand = new RelayTokenOnDemand({
    activeToken: () => {
      const broker = relay.activeBroker()
      return broker instanceof RelaySessionBroker ? broker.relayToken : null
    },
    mint: async () => {
      if (authConfig.relayAuthMode === 'host-key') {
        return exchangeRelayHostKeyAuthorization({ relayUrl: authConfig.relayDirectorUrl, keypair })
      }
      const context = await readRelayAuthContext(authConfig, userDataPath)
      return context?.accessToken
        ? exchangeRelayAuthorization({
            endpoint: authConfig.relayTokenEndpoint,
            accessToken: context.accessToken,
            keypair
          })
        : null
    }
  })
  return () => (relay.isStopped() ? Promise.resolve(null) : onDemand.token())
}
