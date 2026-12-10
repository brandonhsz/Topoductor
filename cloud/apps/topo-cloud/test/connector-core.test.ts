import {
  ConnectorHelloResponseSchema,
  ConnectorPollResponseSchema,
  CONNECTOR_LIMITS
} from '@topo-cloud/connector-contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enqueueDelivery } from '../src/connector/connector-delivery-queue'
import { readPollPacing } from '../src/connector/connector-poll'
import { getDatabase } from '../src/database/topo-cloud-database'
import { freshCloudDatabasePerTest } from './cloud-test-server'
import { ConnectorHost, testBot, setConnectorTestEnv } from './connector-host'

freshCloudDatabasePerTest()
beforeEach(setConnectorTestEnv)
afterEach(() => {
  vi.useRealTimers()
})

const HOOK = 'wh_AAAAAAAAAAAAAAAA'
const CALL = 'call_AAAAAAAAAAAAAAAAAAAA'

/** A webhook trigger delivery, queued through the generic API the way any source does. */
function queueTrigger(host: ConnectorHost, id = CALL, expiresAt = Date.now() + 60 * 60_000) {
  return enqueueDelivery({
    userId: host.userId,
    machineId: host.machineId,
    deliveryId: `trigger:${id}`,
    kind: 'trigger',
    conversation: { source: 'webhook', externalId: `trigger:${id}` },
    expiresAt,
    fields: {
      automationId: 'auto-1',
      triggerId: `wh-${HOOK}`,
      botId: 'bot-1',
      event: {
        key: id,
        actorId: `webhook:${HOOK}`,
        occurredAt: Date.now(),
        webhook: { callId: id, epoch: 1, hostGen: 1 }
      }
    },
    requiresFeatures: ['trigger', 'webhook'],
    requiresSource: null
  })
}

describe('hello', () => {
  it('needs a connector token', async () => {
    const host = await ConnectorHost.signIn()
    expect((await host.call('PUT', '/v1/connector/hello', host.helloBody(), null)).status).toBe(401)
    expect(
      (await host.call('PUT', '/v1/connector/hello', host.helloBody(), 'tck_forged')).json
    ).toEqual({
      error: 'invalid_token'
    })
  })

  it('answers a rising revision and the features this cloud serves, never a wake offer', async () => {
    const host = await ConnectorHost.signIn()
    const first = await host.hello()
    expect(first.status).toBe(200)
    expect(ConnectorHelloResponseSchema.parse(first.json)).toBeTruthy()
    expect(first.json).toEqual({ helloRev: 1, features: ['bots.pages', 'webhooks'] })
    expect((await host.hello()).json.helloRev).toBe(2)
  })

  it('leaves webhooks out without a valid sealing key, or when switched off', async () => {
    const host = await ConnectorHost.signIn()
    process.env.TOPO_CLOUD_SECRET_KEY = 'too-short'
    expect((await host.hello()).json.features).toEqual(['bots.pages'])
    setConnectorTestEnv()
    process.env.TOPO_CLOUD_WEBHOOKS = '0'
    expect((await host.hello()).json.features).toEqual(['bots.pages'])
  })

  it('refuses a malformed or oversized hello', async () => {
    const host = await ConnectorHost.signIn()
    expect((await host.hello({ runtime: 'toaster' })).status).toBe(400)
    const huge = 'x'.repeat(CONNECTOR_LIMITS.maxRequestBytes)
    expect((await host.hello({ hostName: huge })).json).toEqual({ error: 'request_too_large' })
  })

  it('replaces the host bots it lists, and keeps them when it lists none', async () => {
    const host = await ConnectorHost.signIn()
    await host.hello({ bots: [testBot('a'), testBot('b')] })
    const db = await getDatabase()
    const ids = async () =>
      (await db.execute('SELECT bot_id FROM connector_host_bots ORDER BY bot_id')).rows.map(
        (row) => row.bot_id
      )
    expect(await ids()).toEqual(['a', 'b'])
    await host.hello({ bots: undefined })
    expect(await ids()).toEqual(['a', 'b'])
    await host.hello({ bots: [testBot('c')] })
    expect(await ids()).toEqual(['c'])
  })

  it('takes a paged hello whole, or refuses it with bot_pages_missing', async () => {
    const host = await ConnectorHost.signIn()
    const page = (index: number, ids: string[]) =>
      host.call('PUT', '/v1/connector/bot-pages', {
        v: 1,
        inventoryId: 'inv-1',
        index,
        pages: 2,
        bots: ids.map((id) => testBot(id))
      })
    expect((await page(0, ['a'])).status).toBe(204)
    const missing = await host.hello({
      bots: undefined,
      botPages: { inventoryId: 'inv-1', pages: 2 }
    })
    expect(missing).toMatchObject({ status: 409, json: { error: 'bot_pages_missing' } })
    await page(0, ['a'])
    await page(1, ['b'])
    expect(
      (await host.hello({ bots: undefined, botPages: { inventoryId: 'inv-1', pages: 2 } })).status
    ).toBe(200)
    const db = await getDatabase()
    expect((await db.execute('SELECT COUNT(*) AS n FROM connector_host_bots')).rows[0]?.n).toBe(2)
    expect((await db.execute('SELECT COUNT(*) AS n FROM connector_bot_pages')).rows[0]?.n).toBe(0)
  })
})

describe('poll', () => {
  it('refuses a stale revision with hello_required', async () => {
    const host = await ConnectorHost.signIn()
    expect((await host.poll()).json).toEqual({ error: 'hello_required' })
    await host.hello()
    const stale = host.helloRev
    await host.hello()
    expect((await host.call('POST', '/v1/connector/poll', { v: 1, helloRev: stale })).status).toBe(
      409
    )
  })

  it('lists unsettled deliveries on the first poll after a hello only, and paces an empty answer', async () => {
    const host = await ConnectorHost.signIn()
    await host.hello()
    const first = await host.poll()
    expect(ConnectorPollResponseSchema.parse(first.json)).toBeTruthy()
    expect(first.json).toMatchObject({
      v: 1,
      unsettled: [],
      deliveries: [],
      control: { pausedForMs: 5000 }
    })
    expect((await host.poll()).json.unsettled).toBeUndefined()
  })

  it('holds an empty poll for the configured time, checking for work', async () => {
    process.env.TOPO_CONNECTOR_POLL_HOLD_MS = '400'
    process.env.TOPO_CONNECTOR_POLL_CHECK_MS = '100'
    const host = await ConnectorHost.signIn()
    await host.hello()
    await host.poll()
    const started = Date.now()
    const empty = await host.poll()
    expect(Date.now() - started).toBeGreaterThanOrEqual(350)
    expect(empty.json.holdMs).toBe(400)
    setTimeout(() => void queueTrigger(host), 150)
    const waited = Date.now()
    const answered = await host.poll()
    expect(Date.now() - waited).toBeLessThan(400)
    expect((answered.json.deliveries as unknown[]).length).toBe(1)
    expect(answered.json.control).toBeUndefined()
    delete process.env.TOPO_CONNECTOR_POLL_CHECK_MS
  })

  it('ends a held poll with 409 once a newer hello lands', async () => {
    process.env.TOPO_CONNECTOR_POLL_HOLD_MS = '2000'
    process.env.TOPO_CONNECTOR_POLL_CHECK_MS = '100'
    const host = await ConnectorHost.signIn()
    await host.hello()
    await host.poll()
    const held = host.poll()
    await new Promise((resolve) => setTimeout(resolve, 150))
    await host.hello()
    expect((await held).json).toEqual({ error: 'hello_required' })
    delete process.env.TOPO_CONNECTOR_POLL_CHECK_MS
  })

  it('sends a delivery only to a host whose hello takes its kind', async () => {
    const host = await ConnectorHost.signIn()
    await host.hello({ features: ['answer'] })
    await queueTrigger(host)
    expect((await host.poll()).json.deliveries).toEqual([])
    await host.hello()
    const deliveries = (await host.poll()).json.deliveries as { deliveryId: string; seq: number }[]
    expect(deliveries.map((delivery) => delivery.deliveryId)).toEqual([`trigger:${CALL}`])
    expect(deliveries[0]?.seq).toBeGreaterThan(0)
  })

  it('resends an unreceived delivery after its lease, stops once received, and lists it unsettled', async () => {
    const host = await ConnectorHost.signIn()
    await host.hello()
    await queueTrigger(host)
    expect((await host.poll()).json.deliveries).toHaveLength(1)
    expect((await host.poll()).json.deliveries).toHaveLength(0)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + CONNECTOR_LIMITS.leaseMs + 1_000)
    expect((await host.poll()).json.deliveries).toHaveLength(1)
    expect((await host.ack([{ deliveryId: `trigger:${CALL}`, step: 'received' }])).status).toBe(204)
    vi.setSystemTime(Date.now() + CONNECTOR_LIMITS.leaseMs + 1_000)
    expect((await host.poll()).json.deliveries).toHaveLength(0)
    await host.hello()
    expect((await host.poll()).json.unsettled).toEqual([
      {
        deliveryId: `trigger:${CALL}`,
        conversation: { source: 'webhook', externalId: `trigger:${CALL}` }
      }
    ])
    await host.ack([
      { deliveryId: `trigger:${CALL}`, step: 'done', result: { outcome: 'accepted' } }
    ])
    await host.hello()
    expect((await host.poll()).json.unsettled).toEqual([])
  })

  it('never sends a delivery with too little time left, and expires it', async () => {
    const host = await ConnectorHost.signIn()
    await host.hello()
    await queueTrigger(host, CALL, Date.now() + CONNECTOR_LIMITS.minDeadlineLeftMs)
    expect((await host.poll()).json.deliveries).toEqual([])
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + CONNECTOR_LIMITS.minDeadlineLeftMs + 1)
    await host.poll()
    const db = await getDatabase()
    expect((await db.execute('SELECT outcome FROM connector_deliveries')).rows[0]?.outcome).toBe(
      'expired'
    )
  })

  it('caps a poll at maxDeliveriesPerPoll', async () => {
    const host = await ConnectorHost.signIn()
    await host.hello()
    for (let index = 0; index < CONNECTOR_LIMITS.maxDeliveriesPerPoll + 3; index++) {
      await queueTrigger(host, `call_${String(index).padStart(20, '0')}`)
    }
    expect((await host.poll()).json.deliveries).toHaveLength(CONNECTOR_LIMITS.maxDeliveriesPerPoll)
    expect((await host.poll()).json.deliveries).toHaveLength(3)
  })

  it('refuses a delivery the contract would not let a machine read', async () => {
    const host = await ConnectorHost.signIn()
    await expect(
      enqueueDelivery({
        userId: host.userId,
        machineId: host.machineId,
        deliveryId: 'bad',
        kind: 'trigger',
        conversation: { source: 'webhook', externalId: 'bad' },
        expiresAt: Date.now() + 60_000,
        fields: { automationId: 'a', triggerId: 't1', botId: 'b', event: { key: 'k' } },
        requiresFeatures: [],
        requiresSource: null
      })
    ).rejects.toThrow(/not a trigger delivery/)
  })

  it('reads its pacing from the environment, within bounds', () => {
    expect(readPollPacing({ NODE_ENV: 'test' })).toEqual({
      holdMs: 8000,
      checkMs: 1000,
      pauseMs: 5000
    })
    expect(
      readPollPacing({
        NODE_ENV: 'test',
        TOPO_CONNECTOR_POLL_HOLD_MS: '90000',
        TOPO_CONNECTOR_POLL_CHECK_MS: '5',
        TOPO_CONNECTOR_POLL_PAUSE_MS: 'soon'
      })
    ).toEqual({ holdMs: 25000, checkMs: 100, pauseMs: 5000 })
  })
})

describe('acks and events', () => {
  it('applies acks only under the current hello', async () => {
    const host = await ConnectorHost.signIn()
    await host.hello()
    const ack = [{ deliveryId: 'nope', step: 'received' }]
    expect((await host.ack(ack)).status).toBe(204)
    expect(
      (await host.call('POST', '/v1/connector/acks', { v: 1, helloRev: 99, acks: ack })).status
    ).toBe(409)
    expect((await host.ack([])).status).toBe(400)
  })

  it('keeps one event batch per seq above the hello mark', async () => {
    const host = await ConnectorHost.signIn()
    await host.hello()
    const batch = (seq: number) =>
      host.call('POST', '/v1/connector/events', {
        v: 2,
        helloRev: host.helloRev,
        seq,
        events: [{ kind: 'snapshot', conversations: [] }, { kind: 'from-the-future' }]
      })
    expect((await batch(0)).status).toBe(204)
    expect((await batch(0)).status).toBe(204)
    expect((await batch(1)).status).toBe(204)
    const db = await getDatabase()
    const rows = (
      await db.execute('SELECT seq, events_json FROM connector_event_batches ORDER BY seq')
    ).rows
    expect(rows.map((row) => row.seq)).toEqual([0, 1])
    expect(JSON.parse(String(rows[0]?.events_json))).toEqual([
      { kind: 'snapshot', conversations: [] }
    ])
    expect(
      (
        await host.call('POST', '/v1/connector/events', {
          v: 1,
          helloRev: 42,
          seq: 5,
          events: [{}]
        })
      ).status
    ).toBe(409)
  })
})
