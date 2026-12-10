import { existsSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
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
import {
  fakeGitHubForSignIn,
  githubBot,
  gitHubRedirectsBack,
  INSTALLATION_ID,
  person,
  REPO,
  sendGitHubWebhook,
  useGitHubAppEnv
} from './github-test-app'

// Drives the desktop's own GitHub code (bots-cloud-client, connector-triggers, connector-replies)
// against these routes, as desktop-connector-contract.test.ts does; skips without the root's
// dependencies.
const REPO_ROOT = join(import.meta.dirname, '../../../..')
const desktopInstalled = existsSync(join(REPO_ROOT, 'node_modules/zod/package.json'))
const ORIGIN = 'http://127.0.0.1:3999'

const load = <T>(path: string) =>
  import(/* @vite-ignore */ join(REPO_ROOT, 'src', path)) as Promise<T>

// Local shapes of the desktop code called here, so its sources stay out of this app's typecheck.
type Result<T> = { ok: true; value: T } | { ok: false; status: number | null; error: string | null }
type Answer<T> = { ok: true; value: T } | { ok: false; error: string }
type Schema = { safeParse(value: unknown): { success: boolean; data?: unknown } }
type Transport = {
  call<T = unknown>(
    path: string,
    body: unknown,
    schema: Schema,
    options?: Record<string, unknown>
  ): Promise<Result<T>>
}
type GitHubBotsClient = {
  startConnect(
    source: 'github',
    options: { loopback: { port: number; nonce: string }; switchAccount: boolean }
  ): Promise<Answer<{ authorizeUrl: string }>>
  redeemConnect(source: 'github', result: string | null): Promise<Answer<unknown>>
  githubState(): Promise<Answer<unknown>>
  setGitHubDefaultBot(botId: string): Promise<Answer<undefined>>
  githubUsers(query: string): Promise<Answer<unknown>>
  unlinkGitHub(userId: string): Promise<Answer<undefined>>
}
type Automation = {
  id: string
  enabled: boolean
  bot: { botId: string }
  on: unknown[]
  missedRunGraceMinutes: number
}
type Modules = {
  transport: {
    ConnectorAccountTransport: new (
      origin: string,
      mint: () => Promise<Result<{ connectorToken: string; expiresAt: number }>>,
      fetchImpl: typeof fetch
    ) => Transport
  }
  hostKey: {
    loadOrCreateConnectorHostKey(userDataPath: string): Promise<unknown>
    signConnectorHostProof(key: unknown, options: Record<string, unknown>): unknown
  }
  hello: {
    connectorHelloSaid(machine: unknown, features: ReadonlySet<string> | null): unknown
    sayConnectorHello(
      machine: unknown,
      said: unknown,
      transport: Transport,
      signal: AbortSignal
    ): Promise<Result<{ answer: { helloRev: number; features?: string[] } }>>
  }
  client: {
    botsCloudClient(cloud: { call: Transport['call'] }): GitHubBotsClient
  }
  triggers: {
    connectorTriggers(automations: Automation[]): unknown[]
    triggerRunEvent(
      automations: Automation[],
      bots: { id: string }[],
      delivery: unknown
    ): Record<string, unknown> | null
  }
  replies: {
    postConnectorReply(
      transport: Transport,
      body: Record<string, unknown>,
      signal: AbortSignal,
      random: () => number
    ): Promise<Result<{ status: string; messageId?: string }>>
  }
  contract: {
    CONNECTOR_PATHS: { poll: string; acks: string }
    ConnectorPollResponse: Schema
    ConnectorDelivery: Schema
  }
}

freshCloudDatabasePerTest()
beforeEach(() => {
  setConnectorTestEnv()
  useGitHubAppEnv()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe.skipIf(!desktopInstalled)("the desktop's GitHub code against this cloud", () => {
  let m: Modules

  beforeAll(async () => {
    m = {
      transport: await load('main/connector-cloud/connector-transport.ts'),
      hostKey: await load('main/connector-cloud/connector-host-key.ts'),
      hello: await load('main/connector-cloud/connector-hello.ts'),
      client: await load('main/connector-cloud/bots-cloud-client.ts'),
      triggers: await load('main/connector-cloud/connector-triggers.ts'),
      replies: await load('main/connector-cloud/connector-replies.ts'),
      contract: await load('shared/connectors/connector-cloud-contract.ts')
    }
  })

  async function desktopTransport(): Promise<Transport> {
    const pkce = desktopPkce()
    const session = (await exchangeCode(await signUpThroughDesktop(new TestBrowser(), pkce), pkce))
      .json
    const userId = (session.cloud as { userId: string }).userId
    const key = await m.hostKey.loadOrCreateConnectorHostKey(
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
          hostKey: m.hostKey.signConnectorHostProof(key, {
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
    return new m.transport.ConnectorAccountTransport(ORIGIN, mint, cloudFetch)
  }

  it('links GitHub, takes a GitHub trigger, starts a chat from a mention and posts its reply', async () => {
    const signal = AbortSignal.timeout(20_000)
    const transport = await desktopTransport()
    const { github, challenges } = fakeGitHubForSignIn()
    let nextComment = 500
    github.on('POST /repos/avena-health/api/issues/:n/comments', () => ({
      status: 201,
      json: { id: nextComment++, html_url: 'https://github.com/c' }
    }))
    github.on('POST /repos/avena-health/api/issues/comments/:id/reactions', () => ({
      status: 201,
      json: {}
    }))
    const cloud = m.client.botsCloudClient({ call: transport.call.bind(transport) })

    // Sign in with GitHub through the loopback, then redeem the trip's result.
    const nonce = randomBytes(32).toString('base64url')
    const started = await cloud.startConnect('github', {
      loopback: { port: 53999, nonce },
      switchAccount: false
    })
    if (!started.ok) {
      throw new Error(`connect refused: ${started.error}`)
    }
    const back = await gitHubRedirectsBack(new URL(started.value.authorizeUrl), challenges)
    const done = new URL(back.headers.get('location')!)
    expect(done.searchParams.get('n')).toBe(nonce)
    const redeemed = await cloud.redeemConnect('github', done.searchParams.get('r'))
    expect(redeemed).toMatchObject({
      ok: true,
      value: { identity: { userId: '7001', handle: 'dana' }, install: 'installed' }
    })
    const state = await cloud.githubState()
    expect(state).toMatchObject({
      ok: true,
      value: {
        account: { userId: '7001', login: 'dana' },
        installations: [{ installationId: INSTALLATION_ID, accountLogin: 'avena-health' }]
      }
    })

    // The machine's hello: a bot on GitHub there and an automation on merged pull requests.
    const bot = githubBot('bot-1', 'ranger', ['7002'])
    const automation: Automation = {
      id: 'auto-merged',
      enabled: true,
      bot: { botId: bot.id },
      on: [
        {
          id: 'gh-merged',
          source: 'github',
          event: 'pr_merged',
          in: [`github:${INSTALLATION_ID}:${REPO.id}`]
        }
      ],
      missedRunGraceMinutes: 30
    }
    const machine = {
      runtime: 'desktop',
      topoVersion: '1.4.312',
      hostName: () => 'Test Mac',
      bots: () => [bot],
      triggers: () => m.triggers.connectorTriggers([automation])
    }
    const said = await m.hello.sayConnectorHello(
      machine,
      m.hello.connectorHelloSaid(machine, null),
      transport,
      signal
    )
    if (!said.ok) {
      throw new Error(`hello refused: ${String(said.status)} ${String(said.error)}`)
    }
    const helloRev = said.value.answer.helloRev
    expect(said.value.answer.features).toEqual(
      expect.arrayContaining([
        'triggers.github2',
        'triggers.workflows',
        'triggers.ci_finished',
        'refs',
        'actions',
        'review'
      ])
    )
    expect(await cloud.setGitHubDefaultBot('bot-1')).toEqual({ ok: true, value: undefined })
    expect(await cloud.githubUsers('nobody')).toEqual({
      ok: true,
      value: { members: [], complete: true }
    })

    const poll = async () => {
      const polled = await transport.call<{ deliveries: unknown[] }>(
        m.contract.CONNECTOR_PATHS.poll,
        { v: 1, helloRev },
        m.contract.ConnectorPollResponse,
        { signal }
      )
      if (!polled.ok) {
        throw new Error('poll failed')
      }
      return polled.value.deliveries.map((raw) => {
        const parsed = m.contract.ConnectorDelivery.safeParse(raw)
        expect(parsed.success).toBe(true)
        return parsed.data as Record<string, unknown>
      })
    }

    await sendGitHubWebhook('pull_request', {
      action: 'closed',
      pull_request: {
        number: 12,
        title: 'Fix checkout',
        body: '',
        html_url: 'https://github.com/avena-health/api/pull/12',
        user: person(7002, 'sam'),
        merged: true,
        head: { ref: 'fix', sha: 'a'.repeat(40), repo: { id: REPO.id } },
        base: { ref: 'main', repo: { id: REPO.id } }
      },
      sender: person(7002, 'sam')
    })
    const [trigger] = await poll()
    expect(m.triggers.triggerRunEvent([automation], [bot], trigger)).toMatchObject({
      triggerId: 'gh-merged',
      source: 'github',
      event: 'pr_merged',
      actorId: '7002',
      subject: 'avena-health/api#12'
    })

    // "@topo-bots ranger …" from someone on its Who can ask starts a chat; its answer posts back.
    await sendGitHubWebhook('issue_comment', {
      action: 'created',
      issue: {
        number: 7,
        title: 'Checkout is down',
        body: 'It 500s',
        html_url: 'https://github.com/i/7',
        user: person(7003, 'lee')
      },
      comment: {
        id: 99,
        body: '@topo-bots ranger what broke?',
        html_url: 'https://github.com/c/99',
        user: person(7002, 'sam')
      },
      sender: person(7002, 'sam')
    })
    const [start] = await poll()
    expect(start).toMatchObject({
      kind: 'start',
      prompt: 'what broke?',
      asker: { role: 'member', name: 'sam' }
    })
    const reply = await m.replies.postConnectorReply(
      transport,
      {
        replyId: 'reply-1',
        conversation: start!.conversation,
        turnId: Date.now(),
        text: 'The session cookie.'
      },
      signal,
      Math.random
    )
    expect(reply).toMatchObject({ ok: true, value: { status: 'posted' } })
    expect(github.posted('/repos/avena-health/api/issues/7/comments').at(-1)!.body.body).toBe(
      'The session cookie.\n\n<sub>— Bot ranger · Topo</sub>'
    )

    expect(await cloud.unlinkGitHub('7001')).toEqual({ ok: true, value: undefined })
    expect(await cloud.githubState()).toMatchObject({ ok: true, value: { account: null } })
  })
})
