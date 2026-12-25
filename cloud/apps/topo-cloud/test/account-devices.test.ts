import { createHash, randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { freshCloudDatabasePerTest } from './cloud-test-server'
import {
  authorizeUrl,
  desktopPkce,
  exchangeCode,
  LOCAL_PROFILE_ID,
  location,
  LOOPBACK_REDIRECT,
  MACHINE_ID,
  postJson,
  signUpThroughDesktop,
  TestBrowser
} from './browser-session'

freshCloudDatabasePerTest()

beforeEach(() => {
  process.env.TOPO_ACCOUNT_DEVICES_POLL_HOLD_MS = '0'
})

afterEach(() => {
  delete process.env.TOPO_ACCOUNT_DEVICES_POLL_HOLD_MS
})

const LAPTOP = 'machine_laptop_0123456789'
const key32 = () => randomBytes(32).toString('base64')
const relayHostIdFor = (publicKey: string) =>
  createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('base64url').slice(0, 16)

type Device = {
  machineId: string
  accessToken: string
  devicePublicKey: string
  sealPublicKey: string
  hostPublicKey: string
}

/** Another computer signs in to the same account with its own browser. */
async function signInAnotherMachine(machineId: string): Promise<string> {
  const browser = new TestBrowser()
  const pkce = desktopPkce()
  const toSignIn = location(await browser.get(authorizeUrl(pkce)))
  const callback = location(
    await browser.postForm('/web/sign-in', {
      email: 'ana@example.test',
      password: 'correct horse battery',
      authorize: toSignIn.searchParams.get('authorize') ?? ''
    })
  )
  const code = callback.searchParams.get('code') ?? ''
  const session = await postJson('/v1/desktop/auth/session', {
    code,
    codeVerifier: pkce.codeVerifier,
    nonce: pkce.nonce,
    redirectUri: LOOPBACK_REDIRECT,
    state: pkce.state,
    localProfileId: LOCAL_PROFILE_ID,
    machineId
  })
  expect(session.status).toBe(200)
  return String(session.json.accessToken)
}

async function twoDevices(): Promise<{ desk: Device; laptop: Device }> {
  const browser = new TestBrowser()
  const pkce = desktopPkce()
  const first = (await exchangeCode(await signUpThroughDesktop(browser, pkce), pkce)).json
  const device = (machineId: string, accessToken: string): Device => ({
    machineId,
    accessToken,
    devicePublicKey: key32(),
    sealPublicKey: key32(),
    hostPublicKey: key32()
  })
  return {
    desk: device(MACHINE_ID, String(first.accessToken)),
    laptop: device(LAPTOP, await signInAnotherMachine(LAPTOP))
  }
}

function poll(device: Device, overrides: Record<string, unknown> = {}) {
  return postJson(
    '/v1/account-devices/poll',
    {
      v: 1,
      machineId: device.machineId,
      kind: 'desktop',
      label: device.machineId,
      platform: 'win32',
      topoVersion: '1.4.353',
      devicePublicKey: device.devicePublicKey,
      sealPublicKey: device.sealPublicKey,
      host: { publicKey: device.hostPublicKey, relayHostId: relayHostIdFor(device.hostPublicKey) },
      ...overrides
    },
    device.accessToken
  )
}

describe('account devices', () => {
  it('lists every signed-in device of the account, online, without their seal keys', async () => {
    const { desk, laptop } = await twoDevices()
    await poll(desk)
    const answer = await poll(laptop)
    expect(answer.status).toBe(200)
    const devices = answer.json.devices as Record<string, unknown>[]
    expect(devices.map((device) => [device.machineId, device.self, device.online]).sort()).toEqual(
      [
        [LAPTOP, true, true],
        [MACHINE_ID, false, true]
      ].sort()
    )
    expect(devices.every((device) => !('sealPublicKey' in device))).toBe(true)
  })

  it('carries a sealed offer from host to requester, only to the key that asked', async () => {
    const { desk, laptop } = await twoDevices()
    await poll(desk)
    await poll(laptop)
    const asked = await postJson(
      '/v1/account-devices/offer-requests',
      { v: 1, machineId: LAPTOP, hostMachineId: MACHINE_ID },
      laptop.accessToken
    )
    expect(asked.status).toBe(200)
    const requestId = String(asked.json.requestId)
    const again = await postJson(
      '/v1/account-devices/offer-requests',
      { v: 1, machineId: LAPTOP, hostMachineId: MACHINE_ID },
      laptop.accessToken
    )
    expect(again.json.requestId).toBe(requestId)

    // Waiting for the host's offer, the laptop polls again soon.
    expect((await poll(laptop)).json.pausedForMs).toBe(5000)

    const hostPoll = await poll(desk)
    expect(hostPoll.json.requests).toEqual([
      {
        id: requestId,
        requesterMachineId: LAPTOP,
        devicePublicKey: laptop.devicePublicKey,
        sealPublicKey: laptop.sealPublicKey
      }
    ])
    // Leased: the next poll inside the lease doesn't hand it out twice.
    expect((await poll(desk)).json.requests).toEqual([])

    const answered = await postJson(
      '/v1/account-devices/results',
      { v: 1, machineId: MACHINE_ID, results: [{ requestId, ok: true, sealedOffer: 'sealed-bytes' }] },
      desk.accessToken
    )
    expect(answered.status).toBe(200)
    const delivered = await poll(laptop)
    expect(delivered.json.offers).toEqual([
      { requestId, hostMachineId: MACHINE_ID, sealedOffer: 'sealed-bytes' }
    ])
    // Nothing owed any more: the usual pause.
    expect(delivered.json.pausedForMs).toBe(60000)
    // A new device key on the laptop no longer sees offers sealed for the old one.
    expect((await poll(laptop, { devicePublicKey: key32() })).json.offers).toEqual([])
  })

  it('refuses a Relay host id that is not the hash of the host key', async () => {
    const { desk } = await twoDevices()
    const answer = await poll(desk, { host: { publicKey: desk.hostPublicKey, relayHostId: 'AAAAAAAAAAAAAAAA' } })
    expect(answer.status).toBe(400)
    expect(answer.json.error).toBe('relay_host_id_mismatch')
  })

  it('refuses a session bound to another machine', async () => {
    const { desk, laptop } = await twoDevices()
    const answer = await poll({ ...laptop, accessToken: desk.accessToken })
    expect(answer.status).toBe(403)
  })

  it('asks only hosts, never a phone', async () => {
    const { desk, laptop } = await twoDevices()
    await poll(desk)
    await poll(laptop, { kind: 'mobile', host: undefined })
    const asked = await postJson(
      '/v1/account-devices/offer-requests',
      { v: 1, machineId: MACHINE_ID, hostMachineId: LAPTOP },
      desk.accessToken
    )
    expect(asked.status).toBe(409)
    expect(asked.json.error).toBe('not_a_host')
  })

  it('revoking a device signs it out and tells hosts its key', async () => {
    const { desk, laptop } = await twoDevices()
    await poll(desk)
    await poll(laptop)
    const revoked = await postJson(
      '/v1/account-devices/revoke',
      { v: 1, machineId: MACHINE_ID, targetMachineId: LAPTOP },
      desk.accessToken
    )
    expect(revoked.status).toBe(200)
    expect((await poll(laptop)).status).toBe(401)
    const hostPoll = await poll(desk)
    expect(hostPoll.json.revokedKeys).toEqual([laptop.devicePublicKey])
    expect(hostPoll.json.revokedMachineIds).toEqual([LAPTOP])
    const laptopRow = (hostPoll.json.devices as Record<string, unknown>[]).find(
      (device) => device.machineId === LAPTOP
    )
    expect(laptopRow?.online).toBe(false)
    expect(laptopRow?.revokedAt).toEqual(expect.any(Number))
  })

  it('keeps devices of other accounts apart', async () => {
    const { desk } = await twoDevices()
    await poll(desk)
    const browser = new TestBrowser()
    const pkce = desktopPkce()
    const other = (await exchangeCode(await signUpThroughDesktop(browser, pkce, 'bo@example.test'), pkce)).json
    const stranger: Device = {
      machineId: MACHINE_ID,
      accessToken: String(other.accessToken),
      devicePublicKey: key32(),
      sealPublicKey: key32(),
      hostPublicKey: key32()
    }
    const answer = await poll(stranger)
    expect((answer.json.devices as unknown[]).length).toBe(1)
    const asked = await postJson(
      '/v1/account-devices/offer-requests',
      { v: 1, machineId: MACHINE_ID, hostMachineId: LAPTOP },
      stranger.accessToken
    )
    expect(asked.status).toBe(404)
  })
})
