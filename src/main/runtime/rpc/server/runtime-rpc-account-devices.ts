// The other devices signed in to this host's own Topo account: each one's keyed row and a Relay invite
// on it, minted when Topo Cloud carries its ask here (account-device-sync.ts), and their rows ended
// when the account revokes their keys.
import type { AccountDeviceOffer } from '../../../../shared/account-devices/account-device-offer'
import { withTimeout } from '../../../../shared/concurrency/promise-timeout-fallback'
import { isDevicePublicKeyB64 } from '../../../../shared/remote-runtime/pairing/device-key-proof'
import type { AccountDeviceAsk } from './pairing/account-device-admission'
import type { DeviceEntry } from './pairing/device-entry'
import { RuntimeRpcBotShareOffers } from './runtime-rpc-bot-share-offers'

// How long an offer waits for an on-demand Relay install before failing the ask.
const RELAY_PROVIDER_INSTALL_WAIT_MS = 15_000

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
    const install = this.mobileRelayPairingProviderInstaller
    if (!this.mobileRelayPairingProvider && install) {
      await withTimeout(install(), RELAY_PROVIDER_INSTALL_WAIT_MS, undefined)
    }
    const relayProvider = this.mobileRelayPairingProvider
    if (!relayProvider) {
      throw new Error('relay_unavailable')
    }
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

  /** Ends every admitted row whose key the account revoked; true when any was ended. */
  forgetAccountDeviceKeys(revokedKeys: readonly string[]): boolean {
    const registry = this.deviceRegistry
    if (!registry || revokedKeys.length === 0) {
      return false
    }
    const revoked = new Set(revokedKeys)
    const rows = registry
      .listDevices()
      .filter(
        (device) =>
          device.accountDevice !== undefined &&
          device.devicePublicKeyB64 !== undefined &&
          revoked.has(device.devicePublicKeyB64)
      )
    return rows.length > 0 && this.revokeDevicesNow(rows)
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
