// Another computer of this Topo account, linked with no pairing step (account-device-sync.ts): kept in
// the paired-server store like any server, its endpoint a Relay one and its token naming this
// account link, so the paired path signs in with the device key the link keeps and dials Relay with
// the link's invite and resume credential.
import type { PairedE2EEDeviceKeyCredential } from '../e2ee/paired-e2ee-client-handshake'
import type { RuntimeRelayCredentialStore } from '../control/remote-runtime-relay-authenticated-channel'
import type { PairedRuntimeConnection } from './paired-runtime-connection'

const ACCOUNT_HOST_TOKEN_PREFIX = 'account-device:'

export type AccountHost = {
  credential: PairedE2EEDeviceKeyCredential
  relay: RuntimeRelayCredentialStore
}

/** How main resolves a link: by its host's Topo Cloud machine id, or by its saved server's id. */
export type AccountHostRegistry = {
  host: (hostMachineId: string) => AccountHost | null
  hostOfEnvironment: (environmentId: string) => AccountHost | null
}

let hosts: AccountHostRegistry | null = null

export function setAccountHosts(registry: AccountHostRegistry | null): void {
  hosts = registry
}

/** The device token an account link's endpoint is saved with. */
export function accountHostDeviceToken(hostMachineId: string): string {
  return `${ACCOUNT_HOST_TOKEN_PREFIX}${hostMachineId}`
}

/** The host machine an endpoint's token names, or null for any other pairing. */
export function accountHostMachineIdOf(deviceToken: string): string | null {
  return deviceToken.startsWith(ACCOUNT_HOST_TOKEN_PREFIX)
    ? deviceToken.slice(ACCOUNT_HOST_TOKEN_PREFIX.length)
    : null
}

export function accountHostKey(deviceToken: string): AccountHost | null {
  const machineId = accountHostMachineIdOf(deviceToken)
  return machineId ? (hosts?.host(machineId) ?? null) : null
}

/** The account link a saved server is, for its Relay credentials; null for any other server. */
export function accountHostOfEnvironment(environmentId: string): AccountHost | null {
  return hosts?.hostOfEnvironment(environmentId) ?? null
}

/** How the paired path signs in to an account link's endpoint: by this device's key, which fails to
 *  sign once the link is gone. Null for any other pairing. */
export function accountHostConnection(
  endpoint: { endpoint: string; deviceToken: string; publicKeyB64: string },
  pairedDeviceId: string | undefined
): PairedRuntimeConnection | null {
  const machineId = accountHostMachineIdOf(endpoint.deviceToken)
  if (!machineId) {
    return null
  }
  return {
    endpoint: endpoint.endpoint,
    hostPublicKeyB64: endpoint.publicKeyB64,
    credential: hosts?.host(machineId)?.credential ?? {
      kind: 'device-key',
      deviceId: pairedDeviceId ?? machineId,
      sign: () => Promise.reject(new Error('This computer is no longer linked to your account.'))
    },
    ...(pairedDeviceId ? { pairedDeviceId } : {})
  }
}
