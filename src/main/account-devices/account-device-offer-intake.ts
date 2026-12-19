// Hosts' offers to this device, as Topo Cloud delivers them sealed: each opened with this device's
// seal key, held to the host key the cloud lists, and saved as that host's paired server.
import {
  openAccountDeviceOffer,
  type AccountDeviceOffer
} from '../../shared/account-devices/account-device-offer'
import type { AccountDevicePollAnswer } from '../../shared/account-devices/account-devices-cloud-contract'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import type { AccountDeviceIdentity } from './account-device-identity'
import type { AccountDeviceLink, AccountDeviceLinkStore } from './account-device-link-store'

export type AccountDeviceServers = {
  /** Saves (or refreshes) the link's server; its id, or null when a hand pairing holds that host. */
  save: (
    link: AccountDeviceLink,
    offer: AccountDeviceOffer,
    label: string
  ) => Promise<string | null>
  exists: (environmentId: string) => Promise<boolean>
  remove: (environmentId: string) => Promise<void>
}

export async function takeDeliveredOffers(
  deps: { links: AccountDeviceLinkStore; servers: AccountDeviceServers },
  identity: AccountDeviceIdentity,
  poll: Pick<AccountDevicePollAnswer, 'devices' | 'offers'>
): Promise<void> {
  for (const delivered of poll.offers) {
    const hostDevice = poll.devices.find((device) => device.machineId === delivered.hostMachineId)
    if (!hostDevice?.host || hostDevice.revokedAt !== null) {
      continue
    }
    const offer = openAccountDeviceOffer(NODE_PAIRED_E2EE_PRIMITIVES, {
      sealSecretKey: identity.sealSecretKey,
      sealed: delivered.sealedOffer,
      expect: { hostMachineId: delivered.hostMachineId }
    })
    // The cloud vouches for the host's key; an offer under another one is not this host's.
    if (!offer || offer.hostPublicKeyB64 !== hostDevice.host.publicKey) {
      continue
    }
    const link = deps.links.get(delivered.hostMachineId)
    if (link?.dismissed || link?.pairedByHand) {
      continue
    }
    if (link?.offer?.relay.inviteToken === offer.relay.inviteToken) {
      continue
    }
    const next: AccountDeviceLink = {
      ...(link ?? { hostMachineId: delivered.hostMachineId, label: hostDevice.label }),
      label: hostDevice.label,
      offer,
      // A fresh invite: whatever was refused or pending belonged to the old one.
      refusedInvite: undefined,
      pendingResume: undefined,
      // Another row on the host (it was reinstalled, or revoked us): the old resume is gone there.
      resume: link?.offer?.deviceId === offer.deviceId ? link.resume : undefined
    }
    deps.links.put(next)
    const environmentId = await deps.servers.save(next, offer, hostDevice.label)
    const saved = deps.links.get(delivered.hostMachineId) ?? next
    deps.links.put(
      environmentId
        ? { ...saved, environmentId }
        : { ...saved, pairedByHand: true, offer: undefined, resume: undefined }
    )
  }
}
