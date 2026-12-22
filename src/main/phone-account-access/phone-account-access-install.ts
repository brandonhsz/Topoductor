import type { ConnectorRuntimeKind } from '../connector-cloud/connector-machine'
import { displayText } from '../connector-cloud/connector-places'
import { mainSessionFetch } from '../network/main-session-fetch'
import type { getTopoCloudAuthConfig } from '../topo-profiles/cloud-auth/profile-cloud-auth-config'
import type { TopoRuntimeService } from '../runtime/topo-runtime'
import { PhoneAccountAccess } from './phone-account-access'
import { PhonePassVerifier } from './phone-pass-verifier'

/** This host's access for phones signed in to its account; null without Topo Cloud. */
export function createPhoneAccountAccess(
  runtime: TopoRuntimeService,
  kind: ConnectorRuntimeKind,
  authConfig: ReturnType<typeof getTopoCloudAuthConfig>
): PhoneAccountAccess | null {
  const cloud = runtime.getConnectorCloud()
  if (!cloud) {
    return null
  }
  return new PhoneAccountAccess({
    cloud,
    kind,
    computer: () => {
      const publicKey = runtime.botShareDevices?.getE2EEPublicKey()
      const name = displayText(runtime.readMachineName())
      return publicKey && name ? { name, platform: process.platform, publicKey } : null
    },
    onComputerReady: (listener) => runtime.onBotShareHostKeyReady(listener),
    passes: new PhonePassVerifier({
      origin: authConfig.configured ? authConfig.config.apiBaseUrl : '',
      fetchImpl: mainSessionFetch
    }),
    mintCode: async (deviceName, pass) =>
      await runtime.botShareDevices?.createAccountPhoneOffer(deviceName, pass),
    endPhones: (removed) => runtime.botShareDevices?.endAccountPhones(removed),
    discardCode: (deviceId) => runtime.botShareDevices?.discardPendingMobilePairingDevice(deviceId)
  })
}
