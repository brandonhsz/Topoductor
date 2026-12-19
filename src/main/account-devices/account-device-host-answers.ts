// As one of its account's hosts, this device answers the others' asks: a keyed row and a Relay invite
// for each, sealed to the asker's seal key so Topo Cloud carries it unread.
import {
  sealAccountDeviceOffer,
  type AccountDeviceOffer,
  type AccountPhoneOffer
} from '../../shared/account-devices/account-device-offer'
import type {
  AccountDeviceOfferResult,
  AccountDevicePollAnswer
} from '../../shared/account-devices/account-devices-cloud-contract'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'

export type AccountDeviceHostSide = {
  /** This host's key and Relay id while it can admit the account's devices; null otherwise. */
  reach: () => { publicKey: string; relayHostId: string } | null
  /** A computer's keyed row and Relay invite. */
  mint: (ask: {
    hostMachineId: string
    machineId: string
    devicePublicKeyB64: string
    name: string
    scope: 'runtime'
  }) => Promise<AccountDeviceOffer>
  /** A phone's pairing link, which its own pairing flow takes unattended. */
  mintPhone: (ask: {
    hostMachineId: string
    machineId: string
    name: string
  }) => Promise<AccountPhoneOffer>
  forget: (revoked: { keys: readonly string[]; machineIds: readonly string[] }) => void
}

/** One result per ask: an asker the account no longer lists is refused, never admitted. */
export async function answerOfferRequests(
  host: AccountDeviceHostSide,
  hostMachineId: string,
  poll: Pick<AccountDevicePollAnswer, 'devices' | 'requests'>
): Promise<AccountDeviceOfferResult[]> {
  const devices = new Map(poll.devices.map((device) => [device.machineId, device]))
  const results: AccountDeviceOfferResult[] = []
  for (const request of poll.requests) {
    const requester = devices.get(request.requesterMachineId)
    if (!requester || requester.revokedAt !== null) {
      results.push({ requestId: request.id, ok: false, error: 'requester_unknown' })
      continue
    }
    try {
      const offer =
        requester.kind === 'mobile'
          ? await host.mintPhone({
              hostMachineId,
              machineId: request.requesterMachineId,
              name: requester.label
            })
          : await host.mint({
              hostMachineId,
              machineId: request.requesterMachineId,
              devicePublicKeyB64: request.devicePublicKey,
              name: requester.label,
              scope: 'runtime'
            })
      results.push({
        requestId: request.id,
        ok: true,
        sealedOffer: sealAccountDeviceOffer(NODE_PAIRED_E2EE_PRIMITIVES, {
          sealKey: request.sealPublicKey,
          offer
        })
      })
    } catch (error) {
      results.push({
        requestId: request.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return results
}
