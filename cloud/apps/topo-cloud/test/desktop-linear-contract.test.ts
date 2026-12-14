import { existsSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  desktopPkce,
  exchangeCode,
  MACHINE_ID,
  signUpThroughDesktop,
  TestBrowser
} from './browser-session'
import { CLOUD_ORIGIN, cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'
import { testBot, setConnectorTestEnv } from './connector-host'
import { FakeLinear, useLinearEnv } from './fake-linear'
import { walkConnectTrip } from './linear-test-setup'

// Drives the desktop's own Linear code (connect trip, Linear settings calls, hello, poll, the
// trigger's run event, the bot's issue comment) against these route handlers and a fake Linear.
// Like desktop-connector-contract.test.ts, it needs the repository root's dependencies.
const REPO_ROOT = join(import.meta.dirname, '../../../..')
const desktopInstalled = existsSync(join(REPO_ROOT, 'node_modules/zod/package.json'))

const load = <T>(path: string) =>
  import(/* @vite-ignore */ join(REPO_ROOT, 'src', path)) as Promise<T>

// Local shapes of the desktop code called here, so its sources stay out of this app's typecheck.
type Result<T> =
  | { ok: true; value: T }
  | { ok: false; status?: number | null; error: string | null }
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
type Linked = { install: string; workspace: { id: string }; identity: { userId: string } }
type BotsClient = {
  startConnect: unknown
  redeemConnect: unknown
  linearState(): Promise<
    Result<{
      installUrl: string
      workspaces: { workspaceId: string; defaultBotId: string | null }[]
    }>
  >
  linearMembers(
    workspaceId: string,
    query: string
  ): Promise<Result<{ members: { id: string; name: string }[] }>>
  setLinearDefaultBot(workspaceId: string, botId: string | null): Promise<Result<undefined>>
  unlinkLinear(workspaceId: string): Promise<Result<undefined>>
}
type ClientModule = { botsCloudClient(cloud: Pick<Transport, 'call'>): BotsClient }
type ConnectModule = {
  connectConnector(
    source: 'linear',
    client: BotsClient,
    options: {
      switchAccount: boolean
      openExternal: (url: string) => Promise<void>
      keepLogin?: (login: { accessToken: string }, linked: Linked) => void
    }
  ): Promise<Result<Linked | null>>
}
type Machine = {
  runtime: 'desktop'
  topoVersion: string
  hostName: () => string
  bots: () => unknown[]
  triggers: () => unknown[]
}
type HelloModule = {
  connectorHelloSaid(machine: Machine, features: ReadonlySet<string> | null): unknown
  sayConnectorHello(
    machine: Machine,
    said: unknown,
    transport: Transport,
    signal: AbortSignal
  ): Promise<Result<{ answer: { helloRev: number; features?: string[] } }>>
}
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
  CONNECTOR_PATHS: { poll: string }
  CONNECTOR_CLIENT_LIMITS: { pollTimeoutMs: number }
  ConnectorPollResponse: Schema
  ConnectorDelivery: Schema
}
type RepliesModule = {
  postConnectorBotMessage(
    transport: Transport,
    botId: string,
    written: { postId: string; issue: string; text: string },
    signal: AbortSignal
  ): Promise<Result<unknown>>
}
type HostKeyModule = {
  loadOrCreateConnectorHostKey(userDataPath: string): Promise<unknown>
  signConnectorHostProof(
    key: unknown,
    options: { userId: string; machineId: string; signedAt: number; reset: boolean }
  ): unknown
}

freshCloudDatabasePerTest()
let fake: FakeLinear
beforeEach(() => {
  setConnectorTestEnv()
  useLinearEnv()
  fake = new FakeLinear()
  fake.install()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe.skipIf(!desktopInstalled)('the desktop’s Linear code against this cloud', () => {
  let transportModule: TransportModule
  let client: ClientModule
  let connect: ConnectModule
  let hello: HelloModule
  let triggers: TriggersModule
  let contract: ContractModule
  let replies: RepliesModule
  let hostKey: HostKeyModule

  beforeAll(async () => {
    transportModule = await load('main/connector-cloud/connector-transport.ts')
    client = await load('main/connector-cloud/bots-cloud-client.ts')
    connect = await load('main/connector-cloud/connector-connect.ts')
    hello = await load('main/connector-cloud/connector-hello.ts')
    triggers = await load('main/connector-cloud/connector-triggers.ts')
    contract = await load('shared/connectors/connector-cloud-contract.ts')
    replies = await load('main/connector-cloud/connector-replies.ts')
    hostKey = await load('main/connector-cloud/connector-host-key.ts')
  })

  /** Signs in and mints connector tokens with the desktop's own host-key proof. */
  async function desktopTransport(): Promise<Transport> {
    const pkce = desktopPkce()
    const session = (await exchangeCode(await signUpThroughDesktop(new TestBrowser(), pkce), pkce))
      .json
    const userId = (session.cloud as { userId: string }).userId
    const key = await hostKey.loadOrCreateConnectorHostKey(
      await mkdtemp(join(tmpdir(), 'topo-host-key-'))
    )
    const mint = async () => {
      const response = await cloudFetch(`${CLOUD_ORIGIN}/v1/desktop/auth/connector-token`, {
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
    return new transportModule.ConnectorAccountTransport(CLOUD_ORIGIN, mint, cloudFetch)
  }

  it('connects, sets a default bot, takes a moved issue as its automation’s run, and comments', async () => {
    const transport = await desktopTransport()
    const signal = AbortSignal.timeout(20_000)
    const bots = client.botsCloudClient(transport)
    const owner = fake.person({ name: 'Olive Owner', displayName: 'olive', admin: true })
    const colleague = fake.person({ name: 'Cole Colleague', displayName: 'cole' })

    // The one-trip connect: the desktop's loopback gets the result, redeems it and keeps the login.
    const kept: string[] = []
    const linked = await connect.connectConnector('linear', bots, {
      switchAccount: false,
      keepLogin: (login) => {
        kept.push(login.accessToken)
      },
      openExternal: async (url) => {
        const { final } = await walkConnectTrip(fake, url, owner)
        const back = await fetch(final!.toString())
        expect(back.ok).toBe(true)
      }
    })
    expect(linked).toMatchObject({
      ok: true,
      value: {
        install: 'installed',
        workspace: { id: fake.org.id },
        identity: { userId: owner.id, handle: 'olive' }
      }
    })
    expect(kept).toHaveLength(1)

    const state = await bots.linearState()
    expect(state).toMatchObject({
      ok: true,
      value: { workspaces: [{ workspaceId: fake.org.id, installed: true, defaultBotId: null }] }
    })
    const members = await bots.linearMembers(fake.org.id, 'cole')
    expect(members.ok && members.value.members.map((member) => member.name)).toEqual([
      'Cole Colleague'
    ])

    // The bot is on in the workspace and its automation listens for issues moving in ENG.
    const bot = testBot('bot-1', {
      name: 'Reviewer',
      handle: 'reviewer',
      sharedAppWorkspaces: [{ source: 'linear', workspaceId: fake.org.id, members: [] }]
    })
    const automation: Automation = {
      id: 'auto-1',
      enabled: true,
      bot: { botId: 'bot-1' },
      on: [{ id: 'rule-1', source: 'linear', event: 'issue_moved', in: ['ENG'] }],
      missedRunGraceMinutes: 30
    }
    const machine: Machine = {
      runtime: 'desktop',
      topoVersion: '1.4.312',
      hostName: () => 'Test Mac',
      bots: () => [bot],
      triggers: () => triggers.connectorTriggers([automation])
    }
    const said = await hello.sayConnectorHello(
      machine,
      hello.connectorHelloSaid(machine, null),
      transport,
      signal
    )
    if (!said.ok) {
      throw new Error(`hello refused: ${String(said.error)}`)
    }
    expect(said.value.answer.features).toEqual(
      expect.arrayContaining(['triggers.inThread', 'actions'])
    )
    // A bot the hello listed is the one Linear requests naming none go to.
    expect((await bots.setLinearDefaultBot(fake.org.id, 'bot-1')).ok).toBe(true)
    const withDefault = await bots.linearState()
    expect(withDefault.ok && withDefault.value.workspaces[0]?.defaultBotId).toBe('bot-1')

    const issue = fake.issue()
    const sent = await fake.sendWebhook({
      type: 'Issue',
      action: 'update',
      actor: { id: colleague.id, type: 'user', name: colleague.name },
      data: fake.issueData(issue, {
        stateId: 'state-done',
        state: { id: 'state-done', name: 'Done', type: 'completed' }
      }),
      updatedFrom: { stateId: 'state-started' }
    })
    expect(sent.status).toBe(200)

    const polled = await transport.call<{ deliveries: unknown[] }>(
      contract.CONNECTOR_PATHS.poll,
      { v: 1, helloRev: said.value.answer.helloRev },
      contract.ConnectorPollResponse,
      { timeoutMs: contract.CONNECTOR_CLIENT_LIMITS.pollTimeoutMs, signal }
    )
    if (!polled.ok) {
      throw new Error('poll failed')
    }
    const [raw] = polled.value.deliveries
    expect(contract.ConnectorDelivery.safeParse(raw).success).toBe(true)
    expect(triggers.triggerRunEvent([automation], [bot as { id: string }], raw)).toMatchObject({
      triggerId: 'rule-1',
      source: 'linear',
      subject: issue.identifier
    })

    // The run comments on the issue as the bot, once for its postId.
    const comment = { postId: 'run-1', issue: issue.identifier, text: 'Shipped; closing the loop.' }
    expect((await replies.postConnectorBotMessage(transport, 'bot-1', comment, signal)).ok).toBe(
      true
    )
    expect((await replies.postConnectorBotMessage(transport, 'bot-1', comment, signal)).ok).toBe(
      true
    )
    expect(fake.comments).toEqual([
      expect.objectContaining({
        issueId: issue.id,
        body: 'Shipped; closing the loop.',
        createAsUser: 'Reviewer'
      })
    ])

    expect((await bots.unlinkLinear(fake.org.id)).ok).toBe(true)
    const after = await bots.linearState()
    expect(after.ok && after.value.workspaces).toEqual([])
  })
})
