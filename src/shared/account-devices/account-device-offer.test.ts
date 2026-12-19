import { describe, expect, it } from 'vitest'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import {
  openAccountDeviceOffer,
  sealAccountDeviceOffer,
  type AccountDeviceOffer
} from './account-device-offer'

const primitives = NODE_PAIRED_E2EE_PRIMITIVES
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')

function offer(): AccountDeviceOffer {
  return {
    v: 1,
    hostMachineId: 'machine_desk_0123456789',
    relay: {
      v: 1,
      directorUrl: 'https://relay.example.test',
      cellUrl: 'https://relay.example.test',
      assignmentEpoch: 1,
      relayHostId: 'AbCdEfGhIjKlMnOp',
      inviteToken: 'a'.repeat(43),
      inviteExpiresAt: Date.now() + 60_000,
      e2eeFraming: 2
    },
    hostPublicKeyB64: b64(primitives.generateKeyPair().publicKey),
    deviceId: 'row-1'
  }
}

describe('account device offers', () => {
  it('opens only with the seal key it was sealed to, from the host asked', () => {
    const seal = primitives.generateKeyPair()
    const other = primitives.generateKeyPair()
    const sent = offer()
    const sealed = sealAccountDeviceOffer(primitives, { sealKey: b64(seal.publicKey), offer: sent })
    expect(
      openAccountDeviceOffer(primitives, {
        sealSecretKey: seal.secretKey,
        sealed,
        expect: { hostMachineId: sent.hostMachineId }
      })
    ).toEqual(sent)
    expect(
      openAccountDeviceOffer(primitives, {
        sealSecretKey: other.secretKey,
        sealed,
        expect: { hostMachineId: sent.hostMachineId }
      })
    ).toBeNull()
    expect(
      openAccountDeviceOffer(primitives, {
        sealSecretKey: seal.secretKey,
        sealed,
        expect: { hostMachineId: 'machine_other_0123456789' }
      })
    ).toBeNull()
  })
})
