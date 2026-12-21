// The other devices signed in to this host's own Topo account: each one's keyed row and a Relay invite
// on it, minted when Topo Cloud carries its ask here (account-device-sync.ts), and their rows ended
// when the account revokes their keys.
import type {
  AccountDeviceOffer,
  AccountPhoneOffer
} from '../../../../shared/account-devices/account-device-offer'
import { PAIRING_OFFER_VERSION } from '../../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { encodePairingOffer } from '../../../../shared/remote-runtime/pairing/pairing'
import { withTimeout } from '../../../../shared/concurrency/promise-timeout-fallback'
import { isDevicePublicKeyB64 } from '../../../../shared/remote-runtime/pairing/device-key-proof'
import type { AccountDeviceAsk } from './pairing/account-device-admission'
import type { DeviceEntry } from './pairing/device-entry'
import { RuntimeRpcBotShareOffers } from './runtime-rpc-bot-share-offers'

// How long an offer waits for an on-demand Relay install before failing the ask.
const RELAY_PROVIDER_INSTALL_WAIT_MS = 15_000
// A phone's invite lapses unused after this; it asks again on its next pass.
const ACCOUNT_PHONE_OFFER_TTL_MS = 10 * 60_000

export class RuntimeRpcAccountDevices extends RuntimeRpcBotShareOffers {
  /** Whether this host can admit the account's devices: it has a host key and a Relay to reach. */
  canHostAccountDevices(): boolean {
    return (
      this.deviceRegistry !== null &&
      this.e2eeKeypair !== null &&
      (this.mobileRelayPairingProvider !== null ||
        this.mobileRelayPairingProviderInstaller !== null)
    )
  }

  async mintAccountDeviceOffer(
    ask: AccountDeviceAsk & { hostMachineId: string }
  ): Promise<AccountDeviceOffer> {
    const registry = this.deviceRegistry
    const hostPublicKeyB64 = this.e2eeKeypair?.publicKeyB64
    if (!registry || !hostPublicKeyB64) {
      throw new Error('account_device_offer_unavailable')
    }
    if (!isDevicePublicKeyB64(ask.devicePublicKeyB64)) {
      throw new Error('invalid_device_key')
    }
    const relayProvider = await this.accountRelayProvider()
    const { device, superseded } = registry.admitAccountDevice({
      machineId: ask.machineId,
      devicePublicKeyB64: ask.devicePublicKeyB64,
      name: ask.name,
      scope: ask.scope
    })
    if (superseded.length > 0) {
      this.revokeDevicesNow(superseded)
    }
    const { relay, binding } = await relayProvider.createPairingRelay(device.deviceId)
    if (!registry.getDevice(device.deviceId)) {
      // Revoked while the invite was minted: the cloud must forget that invite too.
      this.queueRelayDeviceRevoke(binding)
      throw new Error('account_device_revoked')
    }
    if (
      !holdsResumeCredential(registry.getDevice(device.deviceId) ?? device, binding) &&
      !(await this.setRelayDeviceBinding(device.deviceId, binding))
    ) {
      this.queueRelayDeviceRevoke(binding)
      throw new Error('relay_binding_failed')
    }
    return {
      v: 1,
      hostMachineId: ask.hostMachineId,
      relay,
      hostPublicKeyB64,
      deviceId: device.deviceId
    }
  }

  /** The account's phone pairs through a Relay pairing link of its own, trusted without approval. */
  async mintAccountPhoneOffer(ask: {
    hostMachineId: string
    machineId: string
    name: string
  }): Promise<AccountPhoneOffer> {
    const prerequisites = this.validatePairingOfferPrerequisites({})
    if (!prerequisites.available) {
      throw new Error(prerequisites.reason)
    }
    const registry = prerequisites.deviceRegistry
    const relayProvider = await this.accountRelayProvider()
    const { device, superseded } = registry.admitAccountPhone({
      machineId: ask.machineId,
      name: ask.name,
      offerTtlMs: ACCOUNT_PHONE_OFFER_TTL_MS
    })
    if (superseded.length > 0) {
      this.revokeDevicesNow(superseded)
    }
    registry.setMobilePairingConnectionMode(device.deviceId, 'automatic')
    let minted: Awaited<ReturnType<typeof relayProvider.createPairingRelay>>
    try {
      minted = await relayProvider.createPairingRelay(device.deviceId)
    } catch (error) {
      this.revokeDevicesNow([device])
      throw error
    }
    if (!registry.getDevice(device.deviceId)) {
      this.queueRelayDeviceRevoke(minted.binding)
      throw new Error('account_device_revoked')
    }
    if (!(await this.setRelayDeviceBinding(device.deviceId, minted.binding))) {
      this.queueRelayDeviceRevoke(minted.binding)
      this.revokeDevicesNow([device])
      throw new Error('relay_binding_failed')
    }
    return {
      v: 1,
      hostMachineId: ask.hostMachineId,
      pairingCode: encodePairingOffer({
        v: PAIRING_OFFER_VERSION,
        endpoint: prerequisites.endpoint,
        deviceToken: device.token,
        publicKeyB64: prerequisites.publicKeyB64,
        pairedDeviceId: device.deviceId,
        scope: 'mobile',
        relay: minted.relay
      })
    }
  }

  /** Ends every admitted row the account revoked, by key or by machine; true when any was ended. */
  forgetAccountDevices(revoked: {
    keys: readonly string[]
    machineIds: readonly string[]
  }): boolean {
    const registry = this.deviceRegistry
    if (!registry || (revoked.keys.length === 0 && revoked.machineIds.length === 0)) {
      return false
    }
    const keys = new Set(revoked.keys)
    const machines = new Set(revoked.machineIds)
    const rows = registry
      .listDevices()
      .filter(
        (device) =>
          device.accountDevice !== undefined &&
          (machines.has(device.accountDevice.machineId) ||
            (device.devicePublicKeyB64 !== undefined && keys.has(device.devicePublicKeyB64)))
      )
    return rows.length > 0 && this.revokeDevicesNow(rows)
  }

  private async accountRelayProvider(): Promise<
    NonNullable<RuntimeRpcAccountDevices['mobileRelayPairingProvider']>
  > {
    const install = this.mobileRelayPairingProviderInstaller
    if (!this.mobileRelayPairingProvider && install) {
      await withTimeout(install(), RELAY_PROVIDER_INSTALL_WAIT_MS, undefined)
    }
    const relayProvider = this.mobileRelayPairingProvider
    if (!relayProvider) {
      throw new Error('relay_unavailable')
    }
    return relayProvider
  }

  /** Rows admitted for the account's devices, for its device list. */
  listAccountDeviceRows(): readonly DeviceEntry[] {
    return this.deviceRegistry?.listDevices().filter((device) => device.accountDevice) ?? []
  }
}

/** Its resume credential is installed on this Relay host: a fresh invite's expiry would end the
 *  standing Relay demand it keeps. */
function holdsResumeCredential(
  device: DeviceEntry,
  minted: { relayHostId: string; ownerIdentityKey: string }
): boolean {
  const current = device.relayBinding
  return (
    current !== undefined &&
    current.inviteExpiresAt === undefined &&
    current.relayHostId === minted.relayHostId &&
    current.ownerIdentityKey === minted.ownerIdentityKey
  )
}
