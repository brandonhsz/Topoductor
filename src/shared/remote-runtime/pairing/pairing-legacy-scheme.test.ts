import { describe, expect, it } from 'vitest'
import { encodePairingOffer, parsePairingCode } from './pairing'
import type { PairingOffer } from './mobile-relay-pairing-offer'

describe('pairing links from Orca hosts', () => {
  const offer: PairingOffer = {
    v: 2,
    endpoint: 'ws://192.168.1.10:6768',
    deviceToken: 'abcdef1234567890abcdef1234567890abcdef1234567890',
    publicKeyB64: 'dGVzdC1wdWJsaWMta2V5LWJhc2U2NC1lbmNvZGVk'
  }

  it('accepts legacy orca:// pairing links from hosts that have not migrated', () => {
    const code = encodePairingOffer(offer).slice('topo://pair?code='.length)
    expect(parsePairingCode(`orca://pair?code=${code}`)).toEqual(offer)
    expect(parsePairingCode(`orca://pairing?code=${code}`)).toBeNull()
  })
})
