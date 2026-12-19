import nacl from 'tweetnacl'
import { describe, expect, it, vi } from 'vitest'
import {
  openAccountPhoneOffer,
  sealAccountDeviceOffer
} from '../../../src/shared/account-devices/account-device-offer'
import type {
  AccountDevice,
  AccountDevicePollAnswer,
  AccountDevicesCloud
} from '../../../src/shared/account-devices/account-devices-cloud-contract'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../../src/shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import type { TopoAccountDeviceIdentity } from './topo-account-device-identity'
import {
  TopoAccountDeviceSync,
  type TopoAccountDevicesState,
  type TopoAccountPairedHost
} from './topo-account-device-sync'
import { createTopoAccountLinkStore } from './topo-account-link-store'

const SELF = 'phone-machine-id-0001'
const keyOf = (fill: number): string => Buffer.alloc(32, fill).toString('base64')

const seal = nacl.box.keyPair()
const identity: TopoAccountDeviceIdentity = {
  machineId: SELF,
  devicePublicKey: keyOf(1),
  sealPublicKey: Buffer.from(seal.publicKey).toString('base64'),
  sealSecretKey: seal.secretKey
}

function device(overrides: Partial<AccountDevice> & { machineId: string }): AccountDevice {
  return {
    kind: 'desktop',
    label: overrides.machineId,
    platform: 'darwin',
    topoVersion: '1.4.353',
    devicePublicKey: keyOf(9),
    host: null,
    online: true,
    createdAt: 0,
    lastSeenAt: 0,
    revokedAt: null,
    self: false,
    ...overrides
  }
}

function hostDevice(machineId: string, keyFill: number, overrides: Partial<AccountDevice> = {}) {
  return device({
    machineId,
    host: { publicKey: keyOf(keyFill), relayHostId: 'relay-host-id-01' },
    ...overrides
  })
}

function sealedOffer(hostMachineId: string, pairingKey: string): string {
  return sealAccountDeviceOffer(NODE_PAIRED_E2EE_PRIMITIVES, {
    sealKey: identity.sealPublicKey,
    offer: { v: 1, hostMachineId, pairingCode: JSON.stringify({ publicKeyB64: pairingKey }) }
  })
}

function setup(answer: Partial<AccountDevicePollAnswer>, paired: TopoAccountPairedHost[] = []) {
  const poll: AccountDevicePollAnswer = {
    v: 1,
    serverNow: 0,
    devices: [device({ machineId: SELF, kind: 'mobile', self: true })],
    requests: [],
    offers: [],
    revokedKeys: [],
    revokedMachineIds: [],
    ...answer
  }
  const cloud = {
    poll: vi.fn(async () => ({ status: 'ok' as const, value: poll })),
    requestOffer: vi.fn(async () => ({
      status: 'ok' as const,
      value: { requestId: 'r', hostOnline: true }
    })),
    report: vi.fn(),
    revoke: vi.fn()
  } satisfies AccountDevicesCloud
  const stored = new Map<string, string>()
  const links = createTopoAccountLinkStore({
    getItem: async (key) => stored.get(key) ?? null,
    setItem: async (key, value) => {
      stored.set(key, value)
    }
  })
  const pair = vi.fn(async (pairing: { publicKeyB64: string }) => ({
    hostId: `host-for-${pairing.publicKeyB64}`
  }))
  const published: TopoAccountDevicesState[] = []
  const sync = new TopoAccountDeviceSync<{ publicKeyB64: string }>({
    cloud,
    enabled: async () => true,
    self: () => ({ label: 'Pixel 9', platform: 'android', topoVersion: '0.0.1' }),
    identity: async () => identity,
    links,
    pairedHosts: async () => [...paired],
    openOffer: (args) => openAccountPhoneOffer(NODE_PAIRED_E2EE_PRIMITIVES, args),
    readPairingCode: (code) => {
      const parsed: { publicKeyB64: string } = JSON.parse(code)
      return parsed
    },
    pair,
    publish: (state) => published.push(state),
    now: () => 1_000_000
  })
  return { sync, cloud, links, pair, published }
}

describe('TopoAccountDeviceSync', () => {
  it('polls as a phone without holding and asks only online, unpaired, unrevoked hosts', async () => {
    const { sync, cloud } = setup(
      {
        devices: [
          device({ machineId: SELF, kind: 'mobile', self: true }),
          hostDevice('wants-asking', 2),
          hostDevice('offline', 3, { online: false }),
          hostDevice('revoked', 4, { revokedAt: 5 }),
          hostDevice('paired', 5),
          device({ machineId: 'not-a-host' })
        ]
      },
      [{ id: 'paired-card', publicKeyB64: keyOf(5) }]
    )

    await sync.tick()

    expect(cloud.poll).toHaveBeenCalledWith(
      expect.objectContaining({
        machineId: SELF,
        kind: 'mobile',
        devicePublicKey: identity.devicePublicKey,
        sealPublicKey: identity.sealPublicKey,
        hold: false
      })
    )
    expect(cloud.poll.mock.calls[0]).not.toHaveProperty('0.host')
    expect(cloud.requestOffer.mock.calls).toEqual([
      [{ machineId: SELF, hostMachineId: 'wants-asking' }]
    ])
  })

  it('does not ask a host again within a minute of the last ask', async () => {
    const { sync, cloud } = setup({ devices: [hostDevice('desk', 2)] })

    expect(await sync.tick()).toBe(5_000)
    await sync.tick()

    expect(cloud.requestOffer).toHaveBeenCalledTimes(1)
  })

  it('pairs with a delivered offer whose pairing link names the listed host key', async () => {
    const { sync, pair, links, published, cloud } = setup({
      devices: [hostDevice('desk', 2)],
      offers: [
        { requestId: 'req-1', hostMachineId: 'desk', sealedOffer: sealedOffer('desk', keyOf(2)) }
      ]
    })

    await sync.tick()

    expect(pair).toHaveBeenCalledWith({ publicKeyB64: keyOf(2) })
    expect(links.get('desk')).toEqual({
      hostMachineId: 'desk',
      hostPublicKey: keyOf(2),
      hostId: `host-for-${keyOf(2)}`
    })
    expect(cloud.requestOffer).not.toHaveBeenCalled()
    const last = published.at(-1)
    expect(last?.status === 'on' && last.devices.map((entry) => entry.link)).toEqual(['linked'])
  })

  it('refuses a pairing link under another key than the one the account lists', async () => {
    const { sync, pair, links } = setup({
      devices: [hostDevice('desk', 2)],
      offers: [
        { requestId: 'req-1', hostMachineId: 'desk', sealedOffer: sealedOffer('desk', keyOf(7)) }
      ]
    })

    await sync.tick()

    expect(pair).not.toHaveBeenCalled()
    expect(links.get('desk')?.hostId).toBeUndefined()
  })

  it('refuses an offer sealed for another host than the one it came from', async () => {
    const { sync, pair } = setup({
      devices: [hostDevice('desk', 2), hostDevice('other', 3)],
      offers: [
        { requestId: 'req-1', hostMachineId: 'desk', sealedOffer: sealedOffer('other', keyOf(2)) }
      ]
    })

    await sync.tick()

    expect(pair).not.toHaveBeenCalled()
  })

  it('skips offers for a host this phone already has a card for', async () => {
    const { sync, pair, links } = setup(
      {
        devices: [hostDevice('desk', 2)],
        offers: [
          { requestId: 'req-1', hostMachineId: 'desk', sealedOffer: sealedOffer('desk', keyOf(2)) }
        ]
      },
      [{ id: 'by-hand', publicKeyB64: keyOf(2) }]
    )

    await sync.tick()

    expect(pair).not.toHaveBeenCalled()
    expect(links.get('desk')?.hostId).toBe('by-hand')
  })

  it('leaves a host the user removed unlinked until they link it again', async () => {
    const { sync, cloud, links, published } = setup({ devices: [hostDevice('desk', 2)] })
    links.put({ hostMachineId: 'desk', hostPublicKey: keyOf(2), hostId: 'removed-card' })

    await sync.tick()

    expect(cloud.requestOffer).not.toHaveBeenCalled()
    expect(links.get('desk')?.dismissed).toBe(true)
    const last = published.at(-1)
    expect(last?.status === 'on' && last.devices[0]?.link).toBe('dismissed')

    sync.relink('desk')
    await sync.tick()

    expect(cloud.requestOffer).toHaveBeenCalledTimes(1)
  })
})
