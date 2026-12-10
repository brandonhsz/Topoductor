import { existsSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'
import {
  desktopPkce,
  exchangeCode,
  MACHINE_ID,
  signUpThroughDesktop,
  TestBrowser
} from './browser-session'
import { setConnectorTestEnv } from './connector-host'

// Drives the desktop's own connector and webhook client code (src/main/connector-cloud,
// src/main/webhooks) against these route handlers. Like desktop-client-contract.test.ts, it needs the
// repository root's dependencies and skips without them.
const REPO_ROOT = join(import.meta.dirname, '../../../..')
const desktopInstalled = existsSync(join(REPO_ROOT, 'node_modules/zod/package.json'))
const ORIGIN = 'http://127.0.0.1:3999'

const load = <T>(path: string) =>
  import(/* @vite-ignore */ join(REPO_ROOT, 'src', path)) as Promise<T>

// Local shapes of the desktop code called here, so its sources stay out of this app's typecheck.
type Result<T> = { ok: true; value: T } | { ok: false; status: number | null; error: string | null }
type Schema = { safeParse(value: unknown): { success: boolean; data?: unknown } }
type Transport = {
  call<T = unknown>(
    path: string,
    body: unknown,
    schema: Schema,
    options?: { method?: string; timeoutMs?: number; signal?: AbortSignal }
  ): Promise<Result<T>>
}
type TransportModule = {
  ConnectorAccountTransport: new (
    origin: string,
    mint: () => Promise<Result<{ connectorToken: string; expiresAt: number }>>,
    fetchImpl: typeof fetch
  ) => Transport
}
type Bot = { id: string; name: string; agent: string; members: string[]; paused: boolean }
type Machine = {
  runtime: 'desktop'
  topoVersion: string
  hostName: () => string
  bots: () => Bot[]
  triggers: () => unknown[]
}
type HelloModule = {
  connectorHelloSaid(machine: Machine, features: ReadonlySet<string> | null): unknown
  sayConnectorHello(
    machine: Machine,
    said: unknown,
    transport: Transport,
    signal: AbortSignal
  ): Promise<
    Result<{ answer: { helloRev: number; features?: string[]; webhookTombstones?: string[] } }>
  >
}
type View = { hookId: string; state: string; url: string; epoch: number; pendingCalls: number }
type WebhookCalls = {
  mint(body: {
    operationId: string
    automationId: string
    botId: string
  }): Promise<Result<View>> | null
  get(hookId: string): Promise<Result<View>> | null
  reveal(hookId: string, body: Record<string, never>): Promise<Result<{ key: string }>> | null
  envelope(
    callId: string
  ): Promise<
    Result<{ body: { kind: string; value: unknown }; headers: Record<string, string> }>
  > | null
  start(callId: string, runId: string): Promise<Result<{ started: boolean; runId?: string }>> | null
  calls(
    hookId: string
  ): Promise<Result<{ calls: { kind: string; callId?: string; state?: string }[] }>> | null
}
type RoutesModule = { webhookCloudCalls(cloud: () => unknown): WebhookCalls }
type Automation = {
  id: string
  enabled: boolean
  bot: { botId: string }
  on: unknown[]
  missedRunGraceMinutes: number
}
type TriggersModule = {
  connectorTriggers(automations: Automation[]): unknown[]
  triggerRunEvent(
    automations: Automation[],
    bots: { id: string }[],
    delivery: unknown
  ): Record<string, unknown> | null
}
type ContractModule = {
  CONNECTOR_PATHS: { hello: string; poll: string; acks: string }
  CONNECTOR_CLIENT_LIMITS: { pollTimeoutMs: number }
  ConnectorPollResponse: Schema
  ConnectorDelivery: Schema
}
type PollControlModule = {
  obeyConnectorPollControl(
    raw: unknown,
    random: () => number,
    signal: AbortSignal
  ): Promise<string | null>
}
type HostKeyModule = {
  loadOrCreateConnectorHostKey(userDataPath: string): Promise<unknown>
  signConnectorHostProof(
    key: unknown,
    options: { userId: string; machineId: string; signedAt: number; reset: boolean }
  ): unknown
}

freshCloudDatabasePerTest()
beforeEach(() => {
  setConnectorTestEnv()
  process.env.TOPO_CONNECTOR_POLL_PAUSE_MS = '50'
})

describe.skipIf(!desktopInstalled)('the desktop connector against this cloud', () => {
  let transportModule: TransportModule
  let hello: HelloModule
  let routes: RoutesModule
  let triggers: TriggersModule
  let contract: ContractModule
  let pollControl: PollControlModule
  let hostKey: HostKeyModule

  beforeAll(async () => {
    transportModule = await load('main/connector-cloud/connector-transport.ts')
    hello = await load('main/connector-cloud/connector-hello.ts')
    routes = await load('main/webhooks/webhook-cloud-routes.ts')
    triggers = await load('main/connector-cloud/connector-triggers.ts')
    contract = await load('shared/connectors/connector-cloud-contract.ts')
    pollControl = await load('main/connector-cloud/connector-poll-control.ts')
    hostKey = await load('main/connector-cloud/connector-host-key.ts')
  })

  /** Signs in and mints connector tokens with the desktop's own host-key proof, as connector-token-mint does. */
  async function desktopTransport(): Promise<Transport> {
    const pkce = desktopPkce()
    const session = (await exchangeCode(await signUpThroughDesktop(new TestBrowser(), pkce), pkce))
      .json
    const userId = (session.cloud as { userId: string }).userId
    const key = await hostKey.loadOrCreateConnectorHostKey(
      await mkdtemp(join(tmpdir(), 'topo-host-key-'))
    )
    const mint = async () => {
      const response = await cloudFetch(`${ORIGIN}/v1/desktop/auth/connector-token`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${String(session.accessToken)}`
        },
        body: JSON.stringify({
          machineId: MACHINE_ID,
          hostKey: hostKey.signConnectorHostProof(key, {
            userId,
            machineId: MACHINE_ID,
            signedAt: Date.now(),
            reset: false
          })
        })
      })
      const value = (await response.json()) as { connectorToken: string; expiresAt: number }
      return response.ok
        ? { ok: true as const, value }
        : { ok: false as const, status: response.status, error: null }
    }
    return new transportModule.ConnectorAccountTransport(ORIGIN, mint, cloudFetch)
  }

  it('hello, mint, live rule, a caller, poll, acks, envelope and start', async () => {
    const transport = await desktopTransport()
    const signal = AbortSignal.timeout(20_000)
    const bot: Bot = { id: 'bot-1', name: 'Ops', agent: 'claude', members: [], paused: false }
    const automation: Automation = {
      id: 'auto-1',
      enabled: true,
      bot: { botId: bot.id },
      on: [],
      missedRunGraceMinutes: 30
    }
    const machine: Machine = {
      runtime: 'desktop',
      topoVersion: '1.4.312',
      hostName: () => 'Test Mac',
      bots: () => [bot],
      triggers: () => triggers.connectorTriggers([automation])
    }
    const say = async () => {
      const said = await hello.sayConnectorHello(
        machine,
        hello.connectorHelloSaid(machine, null),
        transport,
        signal
      )
      if (!said.ok) {
        throw new Error(`hello refused: ${String(said.status)} ${String(said.error)}`)
      }
      return said.value.answer
    }

    const first = await say()
    expect(first.features).toContain('webhooks')
    const calls = routes.webhookCloudCalls(() => ({
      call: transport.call.bind(transport),
      withConnection: (work: () => Promise<unknown>) => work(),
      cloudFeatures: () => new Set(first.features)
    }))
    const minted = await calls.mint({
      operationId: 'op-1',
      automationId: automation.id,
      botId: bot.id
    })
    if (!minted?.ok) {
      throw new Error('mint failed')
    }
    const { hookId } = minted.value
    expect(minted.value.state).toBe('pending')
    expect(new URL(minted.value.url).pathname).toBe(`/hooks/${hookId}`)

    // The automation saves the rule; the next hello lists it and the hook goes live.
    automation.on = [
      {
        id: `wh-${hookId}`,
        source: 'webhook',
        event: 'call',
        rev: 1,
        where: [{ path: 'body.action', op: '=', values: ['opened'] }],
        subjectFrom: 'body.issue.number'
      }
    ]
    const second = await say()
    expect(second.helloRev).toBeGreaterThan(first.helloRev)
    const live = await calls.get(hookId)
    expect(live?.ok && live.value.state).toBe('live')

    const revealed = await calls.reveal(hookId, {})
    if (!revealed?.ok) {
      throw new Error('reveal failed')
    }
    const caller = await cloudFetch(`${ORIGIN}/hooks/${hookId}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${revealed.value.key}`
      },
      body: JSON.stringify({ action: 'opened', issue: { number: 4512, title: 'Checkout is down' } })
    })
    const receipt = (await caller.json()) as { callId: string; status: string }
    expect(receipt.status).toBe('queued')

    const polled = await transport.call<{
      deliveries: unknown[]
      control?: unknown
      serverNow: number
    }>(
      contract.CONNECTOR_PATHS.poll,
      { v: 1, helloRev: second.helloRev },
      contract.ConnectorPollResponse,
      { timeoutMs: contract.CONNECTOR_CLIENT_LIMITS.pollTimeoutMs, signal }
    )
    if (!polled.ok) {
      throw new Error('poll failed')
    }
    const [raw] = polled.value.deliveries
    const delivery = contract.ConnectorDelivery.safeParse(raw)
    expect(delivery.success).toBe(true)
    const trigger = delivery.data as {
      deliveryId: string
      expiresAt: number
      event: { subject?: string }
    }
    expect(trigger.event.subject).toBe('4512')
    expect(trigger.expiresAt - polled.value.serverNow).toBeGreaterThan(29 * 60_000)
    // The desktop maps it to its automation's run, as its own rule allows.
    expect(triggers.triggerRunEvent([automation], [bot], trigger)).toMatchObject({
      triggerId: `wh-${hookId}`,
      source: 'webhook',
      subject: '4512'
    })

    const acked = await transport.call(
      contract.CONNECTOR_PATHS.acks,
      {
        v: 1,
        helloRev: second.helloRev,
        acks: [{ deliveryId: trigger.deliveryId, step: 'received' }]
      },
      { safeParse: (value: unknown) => ({ success: value === undefined }) },
      { signal }
    )
    expect(acked.ok).toBe(true)

    const envelope = await calls.envelope(receipt.callId)
    expect(envelope?.ok && envelope.value.body).toEqual({
      kind: 'json',
      value: { action: 'opened', issue: { number: 4512, title: 'Checkout is down' } }
    })
    expect(envelope?.ok && envelope.value.headers.authorization).toBeUndefined()
    const started = await calls.start(receipt.callId, 'run-1')
    expect(started?.ok && started.value).toEqual({ started: true, runId: 'run-1' })
    const again = await calls.start(receipt.callId, 'run-1')
    expect(again?.ok && again.value).toEqual({ started: true, runId: 'run-1' })
    const done = await transport.call(
      contract.CONNECTOR_PATHS.acks,
      {
        v: 1,
        helloRev: second.helloRev,
        acks: [{ deliveryId: trigger.deliveryId, step: 'done', result: { outcome: 'accepted' } }]
      },
      { safeParse: (value: unknown) => ({ success: value === undefined }) },
      { signal }
    )
    expect(done.ok).toBe(true)
    const history = await calls.calls(hookId)
    expect(history?.ok && history.value.calls[0]).toMatchObject({
      kind: 'call',
      callId: receipt.callId,
      state: 'started'
    })

    // An empty poll paces the machine with pausedForMs, which its poll control waits out.
    const empty = await transport.call<{ deliveries: unknown[]; control?: unknown }>(
      contract.CONNECTOR_PATHS.poll,
      { v: 1, helloRev: second.helloRev },
      contract.ConnectorPollResponse,
      { timeoutMs: contract.CONNECTOR_CLIENT_LIMITS.pollTimeoutMs, signal }
    )
    if (!empty.ok) {
      throw new Error('poll failed')
    }
    expect(empty.value.control).toEqual({ pausedForMs: 50 })
    const paused = Date.now()
    expect(
      await pollControl.obeyConnectorPollControl(empty.value.control, Math.random, signal)
    ).toBeNull()
    expect(Date.now() - paused).toBeGreaterThanOrEqual(45)

    // A poll under the older hello is refused as the desktop expects: 409, then a new hello.
    const stale = await transport.call(
      contract.CONNECTOR_PATHS.poll,
      { v: 1, helloRev: first.helloRev },
      contract.ConnectorPollResponse,
      { signal }
    )
    expect(stale).toMatchObject({ ok: false, status: 409, error: 'hello_required' })
  })
})
