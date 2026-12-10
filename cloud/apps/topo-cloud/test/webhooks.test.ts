import { createHmac } from 'node:crypto'
import {
  ConnectorDeliverySchema,
  WEBHOOK_KEY_PATTERN,
  WebhookCallsSchema,
  WebhookEnvelopeSchema,
  WebhookViewSchema
} from '@topo-cloud/connector-contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDatabase } from '../src/database/topo-cloud-database'
import { freshCloudDatabasePerTest } from './cloud-test-server'
import {
  callHook,
  ConnectorHost,
  testBot,
  setConnectorTestEnv,
  webhookRule
} from './connector-host'

freshCloudDatabasePerTest()
beforeEach(setConnectorTestEnv)
afterEach(() => {
  vi.useRealTimers()
})

async function hostWithHello(): Promise<ConnectorHost> {
  const host = await ConnectorHost.signIn()
  await host.hello()
  return host
}

async function dbValue(sql: string, args: (string | number)[] = []): Promise<unknown> {
  const db = await getDatabase()
  const row = (await db.execute({ sql, args })).rows[0]
  return row ? Object.values(row)[0] : undefined
}

async function triggerDeliveries(host: ConnectorHost) {
  const deliveries = (await host.poll()).json.deliveries as unknown[]
  return deliveries.map((delivery) => ConnectorDeliverySchema.parse(delivery))
}

describe('minting', () => {
  it('mints a pending hook for a bot on this host, idempotently per operationId', async () => {
    const host = await hostWithHello()
    process.env.TOPO_CLOUD_PUBLIC_URL = 'https://cloud.example.com'
    const minted = await host.mint()
    expect(minted.status).toBe(200)
    const view = WebhookViewSchema.parse(minted.json)
    expect(view).toMatchObject({
      automationId: 'auto-1',
      botId: 'bot-1',
      state: 'pending',
      epoch: 1,
      hostGen: 1,
      keyGeneration: 1,
      adapter: null,
      previousKeyExpiresAt: null,
      lastCall: null,
      pendingCalls: 0
    })
    expect(view.hookId).toMatch(/^wh_[A-Za-z0-9]{16}$/)
    expect(view.url).toBe(`https://cloud.example.com/hooks/${view.hookId}`)
    expect((await host.mint()).json.hookId).toBe(view.hookId)
  })

  it('keeps the key hashed and sealed, never in the clear', async () => {
    const host = await hostWithHello()
    const hookId = String((await host.mint()).json.hookId)
    const key = String(
      (await host.call('POST', `/v1/connector/webhooks/${hookId}/reveal`, { v: 1 })).json.key
    )
    expect(key).toMatch(WEBHOOK_KEY_PATTERN)
    const db = await getDatabase()
    const row = (await db.execute('SELECT * FROM webhooks')).rows[0]
    expect(JSON.stringify(row)).not.toContain(key.slice(7))
    expect(row?.key_hash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuses a bot this host does not list, and a second hook for an automation', async () => {
    const host = await hostWithHello()
    expect((await host.mint('auto-1', 'bot-elsewhere')).json).toEqual({ error: 'bot_not_on_host' })
    expect((await host.mint('auto-1')).status).toBe(200)
    expect((await host.mint('auto-1', 'bot-1', 'op-other')).json).toEqual({
      error: 'automation_has_webhook'
    })
  })

  it('refuses past the mint rate and the host and account caps', async () => {
    const host = await hostWithHello()
    for (let index = 0; index < 20; index++) {
      expect((await host.mint(`auto-${index}`)).status).toBe(200)
    }
    const limited = await host.mint('auto-20')
    expect(limited).toMatchObject({ status: 429, json: { error: 'webhook_mint_rate' } })
    expect(limited.headers.get('retry-after')).toBe('600')
    const db = await getDatabase()
    await db.execute({
      sql: 'UPDATE webhooks SET created_at = ?',
      args: [Date.now() - 2 * 60 * 60_000]
    })
    for (let index = 20; index < 50; index++) {
      await db.execute({
        sql: `INSERT INTO webhooks (hook_id, user_id, machine_id, automation_id, bot_id, state, epoch,
                key_generation, key_hash, key_sealed, run_cap, created_at, updated_at)
              SELECT ?, user_id, machine_id, ?, bot_id, 'live', 1, 1, key_hash, key_sealed, 200, 0, 0
              FROM webhooks LIMIT 1`,
        args: [`wh_x${String(index).padStart(15, '0')}`, `auto-${index}`]
      })
    }
    expect((await host.mint('auto-50')).json).toEqual({ error: 'host_webhook_cap' })
    await db.execute(
      `UPDATE webhooks SET machine_id = 'another_machine_0001' WHERE automation_id != 'auto-0'`
    )
    for (let index = 50; index < 100; index++) {
      await db.execute({
        sql: `INSERT INTO webhooks (hook_id, user_id, machine_id, automation_id, bot_id, state, epoch,
                key_generation, key_hash, key_sealed, run_cap, created_at, updated_at)
              SELECT ?, user_id, 'another_machine_0002', ?, bot_id, 'live', 1, 1, key_hash, key_sealed, 200, 0, 0
              FROM webhooks LIMIT 1`,
        args: [`wh_y${String(index).padStart(15, '0')}`, `auto-${index}`]
      })
    }
    expect((await host.mint('auto-100')).json).toEqual({ error: 'account_webhook_cap' })
  })

  it('is unavailable without the sealing key', async () => {
    const host = await hostWithHello()
    delete process.env.TOPO_CLOUD_SECRET_KEY
    expect(await host.mint()).toMatchObject({
      status: 503,
      json: { error: 'webhooks_unavailable' }
    })
  })

  it("never shows one host another's hooks", async () => {
    const host = await hostWithHello()
    const hookId = String((await host.mint()).json.hookId)
    const other = await ConnectorHost.signIn()
    await other.hello()
    expect((await other.call('GET', `/v1/connector/webhooks/${hookId}`)).status).toBe(404)
    expect((await other.call('GET', '/v1/connector/webhooks')).json).toEqual({ hooks: [] })
    expect(
      ((await host.call('GET', '/v1/connector/webhooks?botId=bot-1')).json.hooks as unknown[])
        .length
    ).toBe(1)
    expect((await host.call('GET', '/v1/connector/webhooks?botId=bot-2')).json).toEqual({
      hooks: []
    })
  })
})

describe('hello and hook state', () => {
  it('makes a hook live once its rule is listed, orphans it once gone, then tombstones it', async () => {
    const host = await hostWithHello()
    const hookId = String((await host.mint()).json.hookId)
    await host.hello({ triggers: [webhookRule(hookId)] })
    const read = async () => (await host.call('GET', `/v1/connector/webhooks/${hookId}`)).json
    expect((await read()).state).toBe('live')
    // Cut or unreadable rules never orphan a hook.
    await host.hello({ triggers: [], triggersTruncated: true })
    expect((await read()).state).toBe('live')
    await host.hello({ triggers: [{ ...webhookRule(hookId), surprise: 1 }] })
    expect((await read()).state).toBe('live')
    await host.hello({ triggers: [] })
    expect((await read()).state).toBe('orphaned')
    const db = await getDatabase()
    await db.execute({
      sql: 'UPDATE webhooks SET orphaned_at = ?',
      args: [Date.now() - 25 * 60 * 60_000]
    })
    const answer = await host.hello({ triggers: [] })
    expect(answer.json.webhookTombstones).toEqual([hookId])
    expect((await host.call('GET', `/v1/connector/webhooks/${hookId}`)).status).toBe(404)
  })

  it('pauses (raising the epoch and cancelling unstarted calls) and resumes', async () => {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook()
    await callHook(hookId, key, { n: 1 })
    const paused = await host.call('PUT', `/v1/connector/webhooks/${hookId}/state`, {
      v: 1,
      operationId: 'p1',
      state: 'paused'
    })
    expect(paused.json).toMatchObject({ state: 'paused', epoch: 2, pendingCalls: 0 })
    expect((await triggerDeliveries(host)).length).toBe(0)
    expect((await callHook(hookId, key, { n: 2 })).json.status).toBe('paused')
    const resumed = await host.call('PUT', `/v1/connector/webhooks/${hookId}/state`, {
      v: 1,
      operationId: 'r1',
      state: 'live'
    })
    expect(resumed.json).toMatchObject({ state: 'live', epoch: 2 })
    // A replayed pause doesn't undo the resume.
    await host.call('PUT', `/v1/connector/webhooks/${hookId}/state`, {
      v: 1,
      operationId: 'p1',
      state: 'paused'
    })
    expect((await host.call('GET', `/v1/connector/webhooks/${hookId}`)).json.state).toBe('live')
  })

  it('deletes a hook: 204, then 404 for its host and its callers', async () => {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook()
    expect((await host.call('DELETE', `/v1/connector/webhooks/${hookId}`)).status).toBe(204)
    expect((await host.call('DELETE', `/v1/connector/webhooks/${hookId}`)).status).toBe(404)
    expect((await callHook(hookId, key, {})).status).toBe(404)
  })
})

describe('calls', () => {
  it('queues a matching call as a trigger delivery for the host', async () => {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook({ subjectFrom: 'body.issue.id' })
    const answer = await callHook(hookId, key, { action: 'opened', issue: { id: 4512 } })
    expect(answer.status).toBe(200)
    expect(answer.json).toMatchObject({ status: 'queued' })
    const callId = String(answer.json.callId)
    const [delivery] = await triggerDeliveries(host)
    expect(delivery).toMatchObject({
      deliveryId: `trigger:${callId}`,
      kind: 'trigger',
      conversation: { source: 'webhook', externalId: `trigger:${callId}` },
      automationId: 'auto-1',
      triggerId: `wh-${hookId}`,
      botId: 'bot-1',
      event: {
        key: callId,
        actorId: `webhook:${hookId}`,
        subject: '4512',
        webhook: { callId, epoch: 1, hostGen: 1 }
      }
    })
    expect(delivery?.expiresAt).toBeGreaterThan(Date.now() + 59 * 60_000)
  })

  it('takes the key in the path too, and refuses a wrong or missing one', async () => {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook()
    expect((await callHook(hookId, key, {}, {}, true)).json.status).toBe('queued')
    expect(await callHook(hookId, `topowh_${'A'.repeat(43)}`, {})).toMatchObject({
      status: 401,
      json: { error: 'invalid_key' }
    })
    expect((await callHook(hookId, null, {})).status).toBe(401)
    expect((await callHook('wh_0000000000000000', key, {})).status).toBe(404)
    const calls = WebhookCallsSchema.parse(
      (await host.call('GET', `/v1/connector/webhooks/${hookId}/calls`)).json
    )
    expect(calls.calls.find((row) => row.kind === 'refused')).toMatchObject({ count: 2 })
    expect(calls.calls.some((row) => row.kind === 'call')).toBe(true)
  })

  it('ignores a call its rule filters out, and one to a pending hook', async () => {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook({
      where: [{ path: 'body.action', op: '=', values: ['opened'] }],
      textContains: 'urgent'
    })
    expect((await callHook(hookId, key, { action: 'closed', note: 'urgent' })).json.status).toBe(
      'ignored'
    )
    expect(
      (await callHook(hookId, key, { action: 'opened', note: 'URGENT please' })).json.status
    ).toBe('queued')
    const pending = String((await host.mint('auto-2')).json.hookId)
    const pendingKey = String(
      (await host.call('POST', `/v1/connector/webhooks/${pending}/reveal`, { v: 1 })).json.key
    )
    expect((await callHook(pending, pendingKey, {})).json.status).toBe('ignored')
  })

  it('answers a retried delivery as a duplicate of the first call', async () => {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook()
    const first = await callHook(hookId, key, { n: 1 }, { 'idempotency-key': 'abc' })
    const again = await callHook(hookId, key, { n: 1 }, { 'idempotency-key': 'abc' })
    expect(again.json).toEqual({ callId: first.json.callId, status: 'duplicate' })
    expect((await triggerDeliveries(host)).length).toBe(1)
  })

  it('scrubs keys and credentials out of the stored envelope', async () => {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook()
    const answer = await callHook(
      hookId,
      key,
      {
        echo: `my key is ${key}`,
        [key]: 'as a name',
        url: `https://x.test/hooks/${hookId}/${key}`
      },
      {
        cookie: 'session=1',
        'x-api-key': 'secret',
        'x-hub-signature-256': 'sha256=00',
        'x-forwarded-for': '1.2.3.4',
        'x-custom': `also ${key}`,
        'user-agent': 'GitHub-Hookshot'
      }
    )
    const envelope = WebhookEnvelopeSchema.parse(
      (await host.call('GET', `/v1/connector/webhook-calls/${String(answer.json.callId)}/envelope`))
        .json
    )
    const stored = JSON.stringify(envelope)
    expect(stored).not.toContain(key.slice(7))
    expect(envelope.headers).toMatchObject({
      'user-agent': 'GitHub-Hookshot',
      'x-custom': 'also [topo webhook key]'
    })
    for (const dropped of [
      'authorization',
      'cookie',
      'x-api-key',
      'x-hub-signature-256',
      'x-forwarded-for'
    ]) {
      expect(envelope.headers[dropped]).toBeUndefined()
    }
    expect(envelope.body).toEqual({
      kind: 'json',
      value: {
        echo: 'my key is [topo webhook key]',
        '[topo webhook key]': 'as a name',
        url: `https://x.test/hooks/${hookId}/[topo webhook key]`
      }
    })
    expect(envelope.truncated).toBe(false)
  })

  it('keeps form and text bodies, and cuts a large one for storage', async () => {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook()
    const form = await callHook(hookId, key, 'a=1&a=2&b=x', {
      'content-type': 'application/x-www-form-urlencoded'
    })
    const envelope = async (answer: { json: Record<string, unknown> }) =>
      (await host.call('GET', `/v1/connector/webhook-calls/${String(answer.json.callId)}/envelope`))
        .json
    expect((await envelope(form)).body).toEqual({ kind: 'form', value: { a: ['1', '2'], b: 'x' } })
    const big = await callHook(hookId, key, 'y'.repeat(300 * 1024), {
      'content-type': 'text/plain'
    })
    const stored = await envelope(big)
    expect(stored.truncated).toBe(true)
    expect((stored.body as { value: string }).value.length).toBe(256 * 1024)
  })

  it('refuses a body over 1 MiB and one too deep to read', async () => {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook()
    expect(
      (await callHook(hookId, key, 'z'.repeat(1024 * 1024 + 1), { 'content-type': 'text/plain' }))
        .status
    ).toBe(413)
    const deep = `${'['.repeat(200)}${']'.repeat(200)}`
    expect((await callHook(hookId, key, deep)).json).toEqual({ error: 'body_too_complex' })
  })

  it('holds a hook to its runs per hour, and tells its host once', async () => {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook()
    const db = await getDatabase()
    await db.execute({ sql: 'UPDATE webhooks SET run_cap = 2 WHERE hook_id = ?', args: [hookId] })
    expect((await callHook(hookId, key, {})).status).toBe(200)
    expect((await callHook(hookId, key, {})).status).toBe(200)
    const over = await callHook(hookId, key, {})
    expect(over).toMatchObject({ status: 429, json: { error: 'over_budget' } })
    expect(over.headers.get('retry-after')).toBe('60')
    await callHook(hookId, key, {})
    const kinds = (await host.poll()).json.deliveries as { kind: string; condition?: string }[]
    expect(kinds.map((delivery) => delivery.kind)).toEqual(['trigger', 'trigger', 'webhook_notice'])
    expect(kinds[2]?.condition).toBe('cap_reached')
  })

  it('holds the account to 300 calls per hour across its hooks', async () => {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook()
    const db = await getDatabase()
    for (let index = 0; index < 300; index++) {
      await db.execute({
        sql: `INSERT INTO webhook_calls (call_id, hook_id, user_id, machine_id, received_at, state, sample, epoch,
                signature_valid) VALUES (?, ?, ?, ?, ?, 'started', 0, 1, 0)`,
        args: [
          `call_${String(index).padStart(20, '0')}`,
          hookId,
          host.userId,
          host.machineId,
          Date.now() - 1_000
        ]
      })
    }
    await db.execute({
      sql: 'UPDATE webhooks SET run_cap = 1000 WHERE hook_id = ?',
      args: [hookId]
    })
    expect((await callHook(hookId, key, {})).status).toBe(429)
  })

  it('sends a sample call past the filters', async () => {
    const host = await hostWithHello()
    const { hookId } = await host.liveHook({ where: [{ path: 'body.never', op: 'exists' }] })
    const sample = await host.call('POST', `/v1/connector/webhooks/${hookId}/sample`, {
      v: 1,
      operationId: 's1'
    })
    const again = await host.call('POST', `/v1/connector/webhooks/${hookId}/sample`, {
      v: 1,
      operationId: 's1'
    })
    expect(again.json).toEqual(sample.json)
    const [delivery] = await triggerDeliveries(host)
    expect(delivery).toMatchObject({
      event: { webhook: { callId: sample.json.callId, sample: true } }
    })
  })
})

describe('keys and secrets', () => {
  it('rotates with an overlap, or stops the old key now and cancels unstarted calls', async () => {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook()
    const rotated = await host.call('POST', `/v1/connector/webhooks/${hookId}/rotate`, {
      v: 1,
      operationId: 'rot1',
      stopNow: false
    })
    expect(rotated.json).toEqual({ cancelledCalls: 0 })
    const view = (await host.call('GET', `/v1/connector/webhooks/${hookId}`)).json
    expect(view.keyGeneration).toBe(2)
    expect(view.previousKeyExpiresAt).toBeGreaterThan(Date.now())
    expect((await callHook(hookId, key, {})).status).toBe(200)
    const second = String(
      (await host.call('POST', `/v1/connector/webhooks/${hookId}/reveal`, { v: 1 })).json.key
    )
    expect(second).not.toBe(key)
    expect((await callHook(hookId, second, {})).status).toBe(200)
    const stopped = await host.call('POST', `/v1/connector/webhooks/${hookId}/rotate`, {
      v: 1,
      operationId: 'rot2',
      stopNow: true
    })
    expect(stopped.json).toEqual({ cancelledCalls: 2 })
    expect((await callHook(hookId, key, {})).status).toBe(401)
    expect((await callHook(hookId, second, {})).status).toBe(401)
    expect((await host.call('GET', `/v1/connector/webhooks/${hookId}`)).json).toMatchObject({
      epoch: 2,
      keyGeneration: 3,
      previousKeyExpiresAt: null
    })
    expect(
      (
        await host.call('POST', `/v1/connector/webhooks/${hookId}/rotate`, {
          v: 1,
          operationId: 'rot2',
          stopNow: true
        })
      ).json
    ).toEqual({ cancelledCalls: 2 })
  })

  it('generates or takes a signing secret, then checks the sender signs with it', async () => {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook()
    const set = await host.call('PUT', `/v1/connector/webhooks/${hookId}/secret`, {
      v: 1,
      operationId: 'sec1',
      adapter: 'github',
      generate: true
    })
    const secret = String(set.json.secret)
    expect(secret).toMatch(/^[0-9a-f]{64}$/)
    const replay = await host.call('PUT', `/v1/connector/webhooks/${hookId}/secret`, {
      v: 1,
      operationId: 'sec1',
      adapter: 'github',
      generate: true
    })
    expect(replay.json).toEqual({ secret })
    const body = JSON.stringify({ zen: 'Keep it logically awesome.' })
    const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
    const signed = await callHook(hookId, key, body, {
      'x-hub-signature-256': signature,
      'x-github-delivery': 'd1'
    })
    expect(signed.json.status).toBe('queued')
    expect((await host.call('GET', `/v1/connector/webhooks/${hookId}`)).json).toMatchObject({
      adapter: 'github',
      lastCall: { state: 'queued', signatureValid: true }
    })
    expect(
      (await callHook(hookId, key, body, { 'x-hub-signature-256': 'sha256=00' })).json
    ).toEqual({
      error: 'invalid_signature'
    })
    const pasted = await host.call('PUT', `/v1/connector/webhooks/${hookId}/secret`, {
      v: 1,
      operationId: 'sec2',
      adapter: 'sentry',
      secret: 'pasted-secret'
    })
    expect(pasted.json).toEqual({})
    const both = await host.call('PUT', `/v1/connector/webhooks/${hookId}/secret`, {
      v: 1,
      operationId: 'sec3',
      adapter: 'sentry',
      secret: 'x',
      generate: true
    })
    expect(both.status).toBe(400)
  })
})

describe('the host side of a call', () => {
  async function queuedCall() {
    const host = await hostWithHello()
    const { hookId, key } = await host.liveHook()
    const callId = String((await callHook(hookId, key, { n: 1 })).json.callId)
    return { host, hookId, key, callId }
  }

  it('grants one start per call, bound to its run', async () => {
    const { host, hookId, callId } = await queuedCall()
    const start = (runId?: string) =>
      host.call('POST', `/v1/connector/webhook-calls/${callId}/start`, {
        v: 1,
        ...(runId ? { runId } : {})
      })
    expect((await start('run-1')).json).toEqual({ started: true, runId: 'run-1' })
    expect((await start('run-1')).json).toEqual({ started: true, runId: 'run-1' })
    expect(await start('run-2')).toMatchObject({
      status: 409,
      json: { error: 'started_for_another_run', runId: 'run-1' }
    })
    expect((await host.call('GET', `/v1/connector/webhooks/${hookId}`)).json).toMatchObject({
      pendingCalls: 0,
      lastCall: { state: 'started' }
    })
  })

  it('holds a start past the hook runs per hour with a retry time', async () => {
    const { host, hookId, key, callId } = await queuedCall()
    const second = String((await callHook(hookId, key, { n: 2 })).json.callId)
    await host.call('POST', `/v1/connector/webhook-calls/${callId}/start`, { v: 1, runId: 'run-1' })
    const db = await getDatabase()
    await db.execute({ sql: 'UPDATE webhooks SET run_cap = 1 WHERE hook_id = ?', args: [hookId] })
    const held = await host.call('POST', `/v1/connector/webhook-calls/${second}/start`, {
      v: 1,
      runId: 'run-2'
    })
    expect(held.json.started).toBe(false)
    expect(Number(held.json.retryAt)).toBeGreaterThan(Date.now() + 59 * 60_000)
  })

  it('answers 410 for a cancelled call and 404 for another host', async () => {
    const { host, hookId, callId } = await queuedCall()
    await host.call('PUT', `/v1/connector/webhooks/${hookId}/state`, {
      v: 1,
      operationId: 'p',
      state: 'paused'
    })
    expect((await host.call('GET', `/v1/connector/webhook-calls/${callId}/envelope`)).json).toEqual(
      { error: 'settled' }
    )
    expect(
      (await host.call('POST', `/v1/connector/webhook-calls/${callId}/start`, { v: 1, runId: 'r' }))
        .status
    ).toBe(410)
    const other = await hostWithHello()
    expect((await other.call('GET', `/v1/connector/webhook-calls/${callId}/envelope`)).status).toBe(
      404
    )
  })

  it('reads the host acks into the call state', async () => {
    const { host, hookId, key, callId } = await queuedCall()
    await host.poll()
    await host.ack([{ deliveryId: `trigger:${callId}`, step: 'received' }])
    expect(await dbValue('SELECT state FROM webhook_calls WHERE call_id = ?', [callId])).toBe(
      'delivered'
    )
    await host.ack([
      {
        deliveryId: `trigger:${callId}`,
        step: 'done',
        result: { outcome: 'refused', reason: 'automation_gone' }
      }
    ])
    expect(await dbValue('SELECT state FROM webhook_calls WHERE call_id = ?', [callId])).toBe(
      'refused'
    )
    const missed = String((await callHook(hookId, key, { n: 2 })).json.callId)
    const db = await getDatabase()
    await db.execute({
      sql: 'UPDATE connector_deliveries SET expires_at = ?',
      args: [Date.now() - 1]
    })
    await host.poll()
    expect(await dbValue('SELECT state FROM webhook_calls WHERE call_id = ?', [missed])).toBe(
      'missed'
    )
  })
})

describe('bots in hellos', () => {
  it('mints for a bot only once a hello lists it', async () => {
    const host = await ConnectorHost.signIn()
    await host.hello({ bots: [] })
    expect((await host.mint()).json.error).toBe('bot_not_on_host')
    await host.hello({ bots: [testBot('bot-1')] })
    expect((await host.mint()).status).toBe(200)
  })
})
