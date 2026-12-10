import { existsSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'
import {
  desktopPkce,
  exchangeCode,
  MACHINE_ID,
  signUpThroughDesktop,
  TestBrowser
} from './browser-session'
import { setConnectorTestEnv } from './connector-host'
import { FakeSlack, OWNER, PUBLIC_URL, SLACK_API, SLACK_WEB, TEAM } from './fake-slack'

// Drives the desktop's own Slack setup, hello, trigger, reply and action code (src/main/connector-cloud)
// against these route handlers and a fake Slack. Like desktop-connector-contract.test.ts, it needs the
// repository root's dependencies and skips without them.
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
    options?: { method?: string; signal?: AbortSignal }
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
type Automation = {
  id: string
  enabled: boolean
  bot: { botId: string }
  on: unknown[]
  missedRunGraceMinutes: number
}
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
  ): Promise<Result<{ answer: { helloRev: number; features?: string[] } }>>
}
type SlackClient = {
  saveSlackGrant(refreshToken: string): Promise<Result<{ teamId: string }>>
  setUpSlackApp(
    botId: string,
    teamId: string
  ): Promise<Result<{ appId: string; authorizeUrl: string; teamId: string }>>
  slackState(botId: string, teamId?: string): Promise<Result<Record<string, unknown>>>
  slackMembers(
    botId: string,
    query: string,
    teamId?: string
  ): Promise<Result<{ members: { id: string; name: string }[] }>>
  handOffSlackApp(botId: string, teamId: string): Promise<Result<{ code: string }>>
  redeemSlackHandOff(code: string): Promise<Result<{ appId: string }>>
  forgetSlackGrant(teamId: string): Promise<Result<undefined>>
}
type BotsClientModule = { botsCloudClient(cloud: Pick<Transport, 'call'>): SlackClient }
type TriggersModule = {
  connectorTriggers(automations: Automation[]): unknown[]
  triggerRunEvent(
    automations: Automation[],
    bots: { id: string }[],
    delivery: unknown
  ): Record<string, unknown> | null
}
type RepliesModule = {
  postConnectorReply(
    transport: Transport,
    body: Record<string, unknown>,
    signal: AbortSignal,
    random: () => number
  ): Promise<Result<unknown>>
  postConnectorBotMessage(
    transport: Transport,
    botId: string,
    body: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<Result<unknown>>
}
type ActionsModule = {
  postConnectorAction(
    transport: Transport,
    request: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<Result<{ ok: boolean; result?: unknown }>>
}
type ContractModule = {
  CONNECTOR_PATHS: { poll: string; acks: string }
  ConnectorPollResponse: Schema
  ConnectorDelivery: Schema
}
type MuteModule = { slackThreadBotUser(externalId: string): string | null }
type HostKeyModule = {
  loadOrCreateConnectorHostKey(userDataPath: string): Promise<unknown>
  signConnectorHostProof(
    key: unknown,
    options: { userId: string; machineId: string; signedAt: number; reset: boolean }
  ): unknown
}

freshCloudDatabasePerTest()
let slack: FakeSlack
beforeEach(() => {
  setConnectorTestEnv()
  process.env.TOPO_CLOUD_PUBLIC_URL = PUBLIC_URL
  process.env.SLACK_API_URL = SLACK_API
  process.env.SLACK_WEB_URL = SLACK_WEB
  slack = new FakeSlack()
  slack.install()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe.skipIf(!desktopInstalled)('the desktop’s Slack code against this cloud', () => {
  let transportModule: TransportModule
  let hello: HelloModule
  let bots: BotsClientModule
  let triggers: TriggersModule
  let replies: RepliesModule
  let actions: ActionsModule
  let contract: ContractModule
  let mute: MuteModule
  let hostKey: HostKeyModule

  beforeAll(async () => {
    transportModule = await load('main/connector-cloud/connector-transport.ts')
    hello = await load('main/connector-cloud/connector-hello.ts')
    bots = await load('main/connector-cloud/bots-cloud-client.ts')
    triggers = await load('main/connector-cloud/connector-triggers.ts')
    replies = await load('main/connector-cloud/connector-replies.ts')
    actions = await load('main/connector-cloud/connector-actions.ts')
    contract = await load('shared/connectors/connector-cloud-contract.ts')
    mute = await load('main/connector-cloud/connector-thread-mute.ts')
    hostKey = await load('main/connector-cloud/connector-host-key.ts')
  })

  /** Signs in and mints connector tokens with the desktop's own host-key proof. */
  async function desktopTransport(email: string): Promise<Transport> {
    const pkce = desktopPkce()
    const session = (
      await exchangeCode(await signUpThroughDesktop(new TestBrowser(), pkce, email), pkce)
    ).json
    const userId = (session.cloud as { userId: string }).userId
    const key = await hostKey.loadOrCreateConnectorHostKey(
      await mkdtemp(join(tmpdir(), 'topo-host-key-'))
    )
    const mint = async () => {
      const response = await cloudFetch(`${PUBLIC_URL}/v1/desktop/auth/connector-token`, {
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
    return new transportModule.ConnectorAccountTransport(PUBLIC_URL, mint, cloudFetch)
  }

  const value = <T>(result: Result<T>): T => {
    if (!result.ok) {
      throw new Error(`refused: ${String(result.status)} ${String(result.error)}`)
    }
    return result.value
  }

  it('sets up the bot’s app, wakes it from a mention, answers, triggers and acts', async () => {
    const signal = AbortSignal.timeout(20_000)
    const transport = await desktopTransport('owner@example.test')
    const bot: Bot = {
      id: 'bot-1',
      name: 'Ops',
      agent: 'claude',
      members: ['UMEMBER'],
      paused: false
    }
    const automation: Automation = {
      id: 'auto-1',
      enabled: true,
      bot: { botId: bot.id },
      on: [
        {
          id: 'r-1',
          source: 'slack',
          event: 'message',
          in: [`slack:${TEAM}:C0DEPLOYS`],
          textContains: 'deploy'
        }
      ],
      missedRunGraceMinutes: 30
    }
    const machine: Machine = {
      runtime: 'desktop',
      topoVersion: '1.4.312',
      hostName: () => 'Test Mac',
      bots: () => [bot],
      triggers: () => triggers.connectorTriggers([automation])
    }
    const said = value(
      await hello.sayConnectorHello(
        machine,
        hello.connectorHelloSaid(machine, null),
        transport,
        signal
      )
    )
    expect(said.answer.features).toEqual(expect.arrayContaining(['slack.teams', 'actions', 'refs']))

    const client = bots.botsCloudClient(transport)
    expect(value(await client.saveSlackGrant(slack.refreshToken()))).toEqual({ teamId: TEAM })
    const setUp = value(await client.setUpSlackApp(bot.id, TEAM))
    const { code, state } = slack.approve(setUp.authorizeUrl)
    expect(
      (await cloudFetch(`${PUBLIC_URL}/v1/slack/oauth/callback?code=${code}&state=${state}`)).status
    ).toBe(200)
    const app = slack.app(setUp.appId)
    expect(value(await client.slackState(bot.id, TEAM))).toMatchObject({
      state: 'installed',
      botUserId: app.botUserId,
      installerUserId: OWNER
    })
    expect(value(await client.slackMembers(bot.id, 'max', TEAM)).members).toEqual([
      { id: 'UMEMBER', name: 'Max Member' }
    ])

    const poll = async () => {
      const polled = value(
        await transport.call<{ deliveries: unknown[] }>(
          contract.CONNECTOR_PATHS.poll,
          { v: 1, helloRev: said.answer.helloRev },
          contract.ConnectorPollResponse,
          { signal }
        )
      )
      return polled.deliveries.map((raw) => {
        const parsed = contract.ConnectorDelivery.safeParse(raw)
        expect(parsed.success).toBe(true)
        return parsed.data as Record<string, unknown> & {
          deliveryId: string
          conversation: { source: string; externalId: string }
        }
      })
    }

    const ts = slack.nextTs()
    await slack.sendEvent(app, {
      type: 'app_mention',
      user: OWNER,
      text: `<@${app.botUserId}> status?`,
      ts,
      channel: 'C0GENERAL'
    })
    const [start] = await poll()
    expect(start).toMatchObject({ kind: 'start', prompt: 'status?', mentioned: true })
    // The desktop's own reading of the thread's id names the bot's Slack user.
    expect(mute.slackThreadBotUser(start!.conversation.externalId)).toBe(app.botUserId)

    const posted = value(
      await replies.postConnectorReply(
        transport,
        { replyId: 'reply-1', conversation: start!.conversation, turnId: 1, text: 'All green.' },
        signal,
        Math.random
      )
    )
    expect(posted).toMatchObject({ status: 'posted' })
    expect(slack.callsTo('chat.postMessage').at(-1)!.params).toMatchObject({
      channel: 'C0GENERAL',
      thread_ts: ts
    })

    const deployTs = slack.nextTs()
    await slack.sendEvent(app, {
      type: 'message',
      channel_type: 'channel',
      user: 'UMEMBER',
      text: 'deploy finished',
      ts: deployTs,
      channel: 'C0DEPLOYS'
    })
    const [trigger] = await poll()
    // The desktop maps it to its automation's run, as its own rule allows.
    expect(triggers.triggerRunEvent([automation], [bot], trigger)).toMatchObject({
      triggerId: 'r-1',
      source: 'slack',
      event: 'message',
      actorId: 'UMEMBER',
      text: 'deploy finished'
    })

    const reacted = value(
      await actions.postConnectorAction(
        transport,
        {
          botId: bot.id,
          verb: 'react',
          ref: `slack:${TEAM}:C0DEPLOYS:${deployTs}`,
          args: { emoji: 'white_check_mark' }
        },
        signal
      )
    )
    expect(reacted).toMatchObject({ ok: true })
    expect(slack.reactions.at(-1)).toMatchObject({
      channel: 'C0DEPLOYS',
      timestamp: deployTs,
      name: 'white_check_mark'
    })

    value(
      await replies.postConnectorBotMessage(
        transport,
        bot.id,
        { postId: 'post-1', channelId: 'C0GENERAL', text: 'Nightly: ok' },
        signal
      )
    )
    expect(slack.callsTo('chat.postMessage').at(-1)!.params).toMatchObject({
      channel: 'C0GENERAL',
      markdown_text: 'Nightly: ok'
    })

    // Another account’s grant makes a new app through the hand-off code: only its own grant can edit it.
    const handOff = value(await client.handOffSlackApp(bot.id, TEAM))
    const helper = bots.botsCloudClient(await desktopTransport('helper@example.test'))
    value(await helper.saveSlackGrant(slack.refreshToken(TEAM, 'UHELPER')))
    expect(value(await helper.redeemSlackHandOff(handOff.code)).appId).not.toBe(app.appId)
    expect(value(await client.slackState(bot.id, TEAM))).toMatchObject({ state: 'created' })

    expect(await client.forgetSlackGrant(TEAM)).toMatchObject({ ok: true })
  })
})
