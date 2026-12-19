import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { AccountWebPushCloud, AccountWebPushListResult } from './account-web-push-cloud'
import {
  AccountWebPushRegistrations,
  withAccountWebPushTargets
} from './account-web-push-registrations'
import { PushDispatcher } from './push-dispatcher'
import type { PushGatewayClient } from './push-gateway-client'

const NOW = Date.UTC(2026, 0, 1)
let dir: string

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  dir = mkdtempSync(join(tmpdir(), 'topo-account-web-push-'))
})

afterEach(() => {
  vi.useRealTimers()
  removeTreeSync(dir)
})

const subscription = (id: string, endpoint = `https://web.push.apple.com/${id}`) => ({
  id,
  endpoint,
  keys: { p256dh: `p256dh-${id}`, auth: `auth-${id}` }
})

let clock = NOW

function harness(initial: AccountWebPushListResult) {
  clock = NOW
  let listed = initial
  const cloud = {
    list: vi.fn(async () => listed),
    retire: vi.fn(async () => {})
  } satisfies AccountWebPushCloud
  let next = 0
  const gateway = {
    registerDevice: vi.fn(async () => ({ ok: true as const, registrationId: `reg-${++next}` })),
    deleteDevice: vi.fn(async () => true)
  } satisfies Pick<PushGatewayClient, 'registerDevice' | 'deleteDevice'>
  const create = () =>
    new AccountWebPushRegistrations({
      cloud,
      gateway,
      storePath: join(dir, 'account-web-push.json'),
      now: () => clock
    })
  return {
    cloud,
    gateway,
    create,
    setListed: (value: AccountWebPushListResult) => {
      listed = value
    }
  }
}

describe('AccountWebPushRegistrations', () => {
  it('registers each account browser with the gateway once and drops removed ones', async () => {
    const h = harness({ status: 'ok', subscriptions: [subscription('a'), subscription('b')] })
    const registrations = h.create()
    await registrations.start()

    expect(h.gateway.registerDevice).toHaveBeenCalledTimes(2)
    expect(h.gateway.registerDevice).toHaveBeenCalledWith({
      deviceId: 'account-web:a',
      platform: 'web',
      token: JSON.stringify({
        endpoint: 'https://web.push.apple.com/a',
        keys: { p256dh: 'p256dh-a', auth: 'auth-a' }
      })
    })
    expect(registrations.listDevices().map((device) => device.deviceId)).toEqual([
      'account-web:a',
      'account-web:b'
    ])

    await registrations.sync()
    expect(h.gateway.registerDevice).toHaveBeenCalledTimes(2)

    h.setListed({ status: 'ok', subscriptions: [subscription('a')] })
    await registrations.sync()
    expect(h.gateway.deleteDevice).toHaveBeenCalledWith('reg-2')
    expect(registrations.listDevices().map((device) => device.deviceId)).toEqual(['account-web:a'])
  })

  it('keeps last known browsers while Topo Cloud is unreachable and clears them on sign-out', async () => {
    const h = harness({ status: 'ok', subscriptions: [subscription('a')] })
    const registrations = h.create()
    await registrations.start()

    h.setListed({ status: 'failed', error: 'offline' })
    await registrations.sync()
    expect(registrations.listDevices()).toHaveLength(1)

    h.setListed({ status: 'signed-out' })
    await registrations.sync()
    expect(registrations.listDevices()).toEqual([])
    expect(h.gateway.deleteDevice).toHaveBeenCalledWith('reg-1')
  })

  it('remembers gateway registrations across restarts so a removed browser is still deleted', async () => {
    const h = harness({ status: 'ok', subscriptions: [subscription('a')] })
    const first = h.create()
    await first.start()
    first.stop()

    h.setListed({ status: 'ok', subscriptions: [] })
    await h.create().start()
    expect(h.gateway.deleteDevice).toHaveBeenCalledWith('reg-1')
  })

  it('retires a subscription on the account when the push service reports it dead', async () => {
    const h = harness({ status: 'ok', subscriptions: [subscription('a')] })
    const registrations = h.create()
    await registrations.start()

    expect(registrations.setPushRegistration('account-web:a', null)).toBe(true)
    expect(h.cloud.retire).toHaveBeenCalledWith(['a'])
    expect(registrations.listDevices()).toEqual([])
  })

  it('re-reads the account before a push only once the list is stale', async () => {
    const h = harness({ status: 'ok', subscriptions: [subscription('a')] })
    const registrations = h.create()
    await registrations.start()
    expect(registrations.freshness()).toBeNull()

    h.setListed({ status: 'ok', subscriptions: [subscription('a'), subscription('b')] })
    clock = NOW + 5 * 60_000
    await registrations.freshness()
    expect(h.cloud.list).toHaveBeenCalledTimes(2)
    expect(registrations.listDevices()).toHaveLength(2)
    expect(registrations.freshness()).toBeNull()
  })

  it('pushes alerts to account browsers but never dismissals', async () => {
    const h = harness({ status: 'ok', subscriptions: [subscription('a')] })
    const registrations = h.create()
    await registrations.start()
    const phone = {
      deviceId: 'phone',
      pushRegistration: { registrationId: 'phone-reg', filter: {}, expiresAt: NOW + 60_000 }
    }
    const sent: string[][] = []
    const dispatcher = new PushDispatcher({
      client: {
        send: async ({ registrationIds }) => {
          sent.push([...registrationIds])
          return {
            ok: true,
            results: registrationIds.map((registrationId) => ({ registrationId, status: 'queued' }))
          }
        }
      },
      registry: withAccountWebPushTargets(
        { listDevices: () => [phone], setPushRegistration: () => true },
        registrations
      )
    })
    dispatcher.start()
    const notification = { notificationSeq: 1, notificationEpoch: 'epoch' }

    dispatcher.enqueue({
      type: 'notification',
      source: 'agent-task-complete',
      title: 'Done',
      body: 'Agent finished',
      desktopAway: false,
      ...notification
    })
    await vi.waitFor(() => expect(sent.flat().sort()).toEqual(['phone-reg', 'reg-1']))

    sent.length = 0
    dispatcher.enqueue({ type: 'dismiss', notificationId: 'n', ...notification })
    await vi.waitFor(() => expect(sent.flat()).toEqual(['phone-reg']))
  })
})
