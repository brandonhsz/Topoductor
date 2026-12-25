import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  openAccountDeviceOffer,
  openAccountPhoneOffer,
  sealAccountDeviceOffer,
  type AccountDeviceOffer
} from '../../shared/account-devices/account-device-offer'
import type {
  AccountDevice,
  AccountDevicePollAnswer,
  AccountDevicesCloud
} from '../../shared/account-devices/account-devices-cloud-contract'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import type { AccountDeviceIdentity } from './account-device-identity'
import { AccountDeviceLinkStore } from './account-device-link-store'
import { AccountDeviceSync, type AccountDeviceServers } from './account-device-sync'

const primitives = NODE_PAIRED_E2EE_PRIMITIVES
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')
const NOW = 1_000_000
const SELF = 'machine_self_0123456789'
const DESK = 'machine_desk_0123456789'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function identity(): AccountDeviceIdentity {
  const device = nacl.sign.keyPair()
  const seal = primitives.generateKeyPair()
  return {
    devicePublicKey: b64(device.publicKey),
    sealPublicKey: b64(seal.publicKey),
    sealSecretKey: seal.secretKey,
    sign: async (message) => nacl.sign.detached(message, device.secretKey)
  }
}

function device(
  overrides: Partial<AccountDevice> & Pick<AccountDevice, 'machineId'>
): AccountDevice {
  return {
    kind: 'desktop',
    label: overrides.machineId,
    platform: 'win32-x64',
    topoVersion: '1.4.353',
    devicePublicKey: b64(nacl.sign.keyPair().publicKey),
    host: null,
    online: true,
    createdAt: NOW,
    lastSeenAt: NOW,
    revokedAt: null,
    self: false,
    ...overrides
  }
}

function offerFor(hostPublicKeyB64: string, deviceId = 'row-on-desk'): AccountDeviceOffer {
  return {
    v: 1,
    hostMachineId: DESK,
    relay: {
      v: 1,
      directorUrl: 'https://relay.example.test',
      cellUrl: 'https://relay.example.test',
      assignmentEpoch: 1,
      relayHostId: 'AbCdEfGhIjKlMnOp',
      inviteToken: 'i'.repeat(43),
      inviteExpiresAt: NOW + 60_000,
      e2eeFraming: 2
    },
    hostPublicKeyB64,
    deviceId
  }
}

function answer(overrides: Partial<AccountDevicePollAnswer> = {}): AccountDevicePollAnswer {
  return {
    v: 1,
    serverNow: NOW,
    devices: [],
    requests: [],
    offers: [],
    revokedKeys: [],
    revokedMachineIds: [],
    ...overrides
  }
}

function sealedOfferOf(body: Parameters<AccountDevicesCloud['report']>[0] | undefined): string {
  const result = body?.results[0]
  return result?.ok ? result.sealedOffer : ''
}

function fakeCloud(answers: AccountDevicePollAnswer[]) {
  const cloud = {
    poll: vi.fn(async () => ({ status: 'ok' as const, value: answers.shift() ?? answer() })),
    requestOffer: vi.fn(async () => ({
      status: 'ok' as const,
      value: { requestId: 'req-1', hostOnline: true }
    })),
    report: vi.fn<AccountDevicesCloud['report']>(async () => ({ status: 'ok', value: null })),
    revoke: vi.fn(async () => ({ status: 'ok' as const, value: null }))
  } satisfies AccountDevicesCloud
  return cloud
}

function fakeServers(): AccountDeviceServers & { saved: Map<string, AccountDeviceOffer> } {
  const saved = new Map<string, AccountDeviceOffer>()
  return {
    saved,
    save: vi.fn(async (link, offer) => {
      const id = link.environmentId ?? `env-${link.hostMachineId}`
      saved.set(id, offer)
      return id
    }),
    exists: vi.fn(async (id: string) => saved.has(id)),
    remove: vi.fn(async (id: string) => void saved.delete(id))
  }
}

function setup(answers: AccountDevicePollAnswer[], host: AccountDeviceSync['deps']['host'] = null) {
  const dir = mkdtempSync(join(tmpdir(), 'account-devices-'))
  dirs.push(dir)
  const keys = identity()
  const cloud = fakeCloud(answers)
  const servers = fakeServers()
  const links = new AccountDeviceLinkStore(dir)
  const sync = new AccountDeviceSync({
    cloud,
    enabled: () => true,
    self: async () => ({
      machineId: SELF,
      kind: 'desktop',
      label: 'Self',
      platform: 'win32-x64',
      topoVersion: '1.4.353'
    }),
    identity: async () => keys,
    host,
    links,
    servers,
    publish: () => {},
    now: () => NOW
  })
  return { sync, cloud, servers, links, keys }
}

describe('AccountDeviceSync', () => {
  it('asks an online host it has no link for, then saves its offer as a server', async () => {
    const hostKey = b64(primitives.generateKeyPair().publicKey)
    const desk = device({
      machineId: DESK,
      host: { publicKey: hostKey, relayHostId: 'AbCdEfGhIjKlMnOp' }
    })
    const answers = [answer({ devices: [desk] })]
    const { sync, cloud, servers, links, keys } = setup(answers)

    await sync.tick()
    expect(cloud.requestOffer).toHaveBeenCalledWith({ machineId: SELF, hostMachineId: DESK })

    const offer = offerFor(hostKey)
    answers.push(
      answer({
        devices: [desk],
        offers: [
          {
            requestId: 'req-1',
            hostMachineId: DESK,
            sealedOffer: sealAccountDeviceOffer(primitives, { sealKey: keys.sealPublicKey, offer })
          }
        ]
      })
    )
    await sync.tick()
    expect(servers.saved.get(`env-${DESK}`)).toEqual(offer)
    expect(links.get(DESK)).toMatchObject({ environmentId: `env-${DESK}`, offer })
    expect(cloud.requestOffer).toHaveBeenCalledTimes(1)
    expect(sync.current()).toMatchObject({
      status: 'on',
      devices: [{ machineId: DESK, link: 'linked' }]
    })
  })

  it('polls rarely while alone on the account, and at the cloud pace once another device shows', async () => {
    const self = device({ machineId: SELF, self: true })
    const revoked = device({ machineId: DESK, revokedAt: NOW - 1 })
    const answers = [
      answer({ devices: [self, revoked], pausedForMs: 60_000 }),
      answer({ devices: [self, device({ machineId: DESK })], pausedForMs: 60_000 })
    ]
    const { sync } = setup(answers)
    expect(await sync.tick()).toBe(5 * 60_000)
    expect(await sync.tick()).toBe(60_000)
  })

  it('ignores an offer under another key than the cloud lists for that host', async () => {
    const hostKey = b64(primitives.generateKeyPair().publicKey)
    const desk = device({
      machineId: DESK,
      host: { publicKey: hostKey, relayHostId: 'AbCdEfGhIjKlMnOp' }
    })
    const answers: AccountDevicePollAnswer[] = []
    const { sync, servers, keys } = setup(answers)
    const forged = offerFor(b64(primitives.generateKeyPair().publicKey))
    answers.push(
      answer({
        devices: [desk],
        offers: [
          {
            requestId: 'req-1',
            hostMachineId: DESK,
            sealedOffer: sealAccountDeviceOffer(primitives, {
              sealKey: keys.sealPublicKey,
              offer: forged
            })
          }
        ]
      })
    )
    await sync.tick()
    expect(servers.save).not.toHaveBeenCalled()
  })

  it('as a host, mints an offer for each ask and seals it to the asker', async () => {
    const phoneSeal = primitives.generateKeyPair()
    const phone = device({ machineId: 'machine_laptop_0123456789', kind: 'desktop' })
    const hostKey = b64(primitives.generateKeyPair().publicKey)
    const mint = vi.fn(async () => offerFor(hostKey, 'row-for-phone'))
    const { sync, cloud } = setup(
      [
        answer({
          devices: [phone],
          requests: [
            {
              id: 'req-9',
              requesterMachineId: phone.machineId,
              devicePublicKey: phone.devicePublicKey,
              sealPublicKey: b64(phoneSeal.publicKey)
            }
          ]
        })
      ],
      {
        reach: () => ({ publicKey: hostKey, relayHostId: 'AbCdEfGhIjKlMnOp' }),
        mint,
        mintPhone: vi.fn(),
        forget: vi.fn()
      }
    )
    await sync.tick()
    expect(mint).toHaveBeenCalledWith({
      hostMachineId: SELF,
      machineId: phone.machineId,
      devicePublicKeyB64: phone.devicePublicKey,
      name: phone.label,
      scope: 'runtime'
    })
    const sealedOffer = sealedOfferOf(cloud.report.mock.calls[0]?.[0])
    expect(cloud.report.mock.calls[0]?.[0].results[0]).toMatchObject({
      requestId: 'req-9',
      ok: true
    })
    expect(
      openAccountDeviceOffer(primitives, {
        sealSecretKey: phoneSeal.secretKey,
        sealed: sealedOffer,
        expect: { hostMachineId: DESK }
      })?.deviceId
    ).toBe('row-for-phone')
  })

  it('as a host, hands a phone a pairing link of its own', async () => {
    const phoneSeal = primitives.generateKeyPair()
    const phone = device({ machineId: 'machine_phone_0123456789', kind: 'mobile' })
    const mint = vi.fn()
    const mintPhone = vi.fn(async () => ({
      v: 1 as const,
      hostMachineId: SELF,
      pairingCode: 'pairing-code'
    }))
    const { sync, cloud } = setup(
      [
        answer({
          devices: [phone],
          requests: [
            {
              id: 'req-7',
              requesterMachineId: phone.machineId,
              devicePublicKey: phone.devicePublicKey,
              sealPublicKey: b64(phoneSeal.publicKey)
            }
          ]
        })
      ],
      {
        reach: () => ({
          publicKey: b64(primitives.generateKeyPair().publicKey),
          relayHostId: 'AbCdEfGhIjKlMnOp'
        }),
        mint,
        mintPhone,
        forget: vi.fn()
      }
    )
    await sync.tick()
    expect(mint).not.toHaveBeenCalled()
    expect(mintPhone).toHaveBeenCalledWith({
      hostMachineId: SELF,
      machineId: phone.machineId,
      name: phone.label
    })
    const sealedOffer = sealedOfferOf(cloud.report.mock.calls[0]?.[0])
    expect(
      openAccountPhoneOffer(primitives, {
        sealSecretKey: phoneSeal.secretKey,
        sealed: sealedOffer,
        expect: { hostMachineId: SELF }
      })?.pairingCode
    ).toBe('pairing-code')
  })

  it('removes the server of a host the account revoked', async () => {
    const hostKey = b64(primitives.generateKeyPair().publicKey)
    const desk = device({
      machineId: DESK,
      host: { publicKey: hostKey, relayHostId: 'AbCdEfGhIjKlMnOp' }
    })
    const { sync, servers, links } = setup([
      answer({ devices: [{ ...desk, revokedAt: NOW, online: false }] })
    ])
    links.put({
      hostMachineId: DESK,
      label: DESK,
      environmentId: 'env-desk',
      offer: offerFor(hostKey)
    })
    servers.saved.set('env-desk', offerFor(hostKey))
    await sync.tick()
    expect(servers.remove).toHaveBeenCalledWith('env-desk')
    expect(links.get(DESK)).toBeUndefined()
  })

  it('leaves a server the user removed removed until they link it again', async () => {
    const hostKey = b64(primitives.generateKeyPair().publicKey)
    const desk = device({
      machineId: DESK,
      host: { publicKey: hostKey, relayHostId: 'AbCdEfGhIjKlMnOp' }
    })
    const answers = [answer({ devices: [desk] }), answer({ devices: [desk] })]
    const { sync, cloud, links } = setup(answers)
    links.put({ hostMachineId: DESK, label: DESK, environmentId: 'env-gone' })
    await sync.tick()
    expect(links.get(DESK)?.dismissed).toBe(true)
    expect(cloud.requestOffer).not.toHaveBeenCalled()
    sync.relink(DESK)
    await sync.tick()
    expect(cloud.requestOffer).toHaveBeenCalledTimes(1)
  })
})
