import { randomBytes } from 'node:crypto'
import { CLOUD_ORIGIN, cloudFetch } from './cloud-test-server'
import {
  desktopPkce,
  exchangeCode,
  MACHINE_ID,
  postJson,
  signUpThroughDesktop,
  TestBrowser
} from './browser-session'

export const TEST_SECRET_KEY = randomBytes(32).toString('base64')

/** Webhooks on, and polls that answer at once, unless a test sets its own pacing. */
export function useConnectorTestEnv(): void {
  process.env.TOPO_CLOUD_SECRET_KEY = TEST_SECRET_KEY
  process.env.TOPO_CONNECTOR_POLL_HOLD_MS = '0'
  process.env.TOPO_CONNECTOR_POLL_PAUSE_MS = '5000'
  delete process.env.TOPO_CLOUD_WEBHOOKS
}

export type Answer = { status: number; json: Record<string, unknown>; headers: Headers }

async function read(response: Response): Promise<Answer> {
  const text = await response.text()
  return {
    status: response.status,
    json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    headers: response.headers
  }
}

export function testBot(id: string, overrides: Record<string, unknown> = {}) {
  return { id, name: `Bot ${id}`, agent: 'claude', members: [], paused: false, ...overrides }
}

export function webhookRule(hookId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `wh-${hookId}`,
    automationId: 'auto-1',
    botId: 'bot-1',
    source: 'webhook',
    event: 'call',
    rev: 1,
    graceMinutes: 60,
    ...overrides
  }
}

/** A signed-in machine with a connector token, speaking to the connector routes as the desktop does. */
export class ConnectorHost {
  helloRev = 0

  constructor(
    readonly token: string,
    readonly userId: string,
    readonly machineId: string
  ) {}

  static async signIn(
    email = `host-${randomBytes(4).toString('hex')}@example.test`
  ): Promise<ConnectorHost> {
    const pkce = desktopPkce()
    const session = (
      await exchangeCode(await signUpThroughDesktop(new TestBrowser(), pkce, email), pkce)
    ).json
    const minted = await postJson(
      '/v1/desktop/auth/connector-token',
      { machineId: MACHINE_ID },
      String(session.accessToken)
    )
    const cloud = session.cloud as { userId: string }
    return new ConnectorHost(String(minted.json.connectorToken), cloud.userId, MACHINE_ID)
  }

  async call(
    method: string,
    path: string,
    body?: unknown,
    token: string | null = this.token
  ): Promise<Answer> {
    return read(
      await cloudFetch(`${CLOUD_ORIGIN}${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(token ? { authorization: `Bearer ${token}` } : {})
        },
        body:
          body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
      })
    )
  }

  helloBody(overrides: Record<string, unknown> = {}) {
    return {
      v: 1,
      contract: 1,
      topoVersion: '1.4.312',
      platform: 'darwin',
      runtime: 'desktop',
      hostName: 'Test Mac',
      agents: [],
      projects: [],
      promptKinds: ['approval', 'question'],
      features: ['answer', 'cancel', 'trigger', 'webhook'],
      sources: ['slack', 'linear', 'github', 'discord'],
      bots: [testBot('bot-1')],
      triggers: [],
      triggersTruncated: false,
      ...overrides
    }
  }

  async hello(overrides: Record<string, unknown> = {}): Promise<Answer> {
    const answer = await this.call('PUT', '/v1/connector/hello', this.helloBody(overrides))
    if (answer.status === 200) {
      this.helloRev = Number(answer.json.helloRev)
    }
    return answer
  }

  poll(extra: Record<string, unknown> = {}) {
    return this.call('POST', '/v1/connector/poll', { v: 1, helloRev: this.helloRev, ...extra })
  }

  ack(acks: unknown[]) {
    return this.call('POST', '/v1/connector/acks', { v: 1, helloRev: this.helloRev, acks })
  }

  mint(automationId = 'auto-1', botId = 'bot-1', operationId = `op-${automationId}`) {
    return this.call('POST', '/v1/connector/webhooks', { v: 1, operationId, automationId, botId })
  }

  /** Mints a hook and makes it live with `rule` overrides; its id and key. */
  async liveHook(rule: Record<string, unknown> = {}): Promise<{ hookId: string; key: string }> {
    const minted = await this.mint(String(rule.automationId ?? 'auto-1'))
    const hookId = String(minted.json.hookId)
    await this.hello({ triggers: [webhookRule(hookId, rule)] })
    const revealed = await this.call('POST', `/v1/connector/webhooks/${hookId}/reveal`, { v: 1 })
    return { hookId, key: String(revealed.json.key) }
  }
}

/** A caller's POST to a hook, as a sender makes it. */
export async function callHook(
  hookId: string,
  key: string | null,
  body: unknown,
  headers: Record<string, string> = {},
  keyInPath = false
): Promise<Answer> {
  const path = keyInPath && key ? `/hooks/${hookId}/${key}` : `/hooks/${hookId}`
  return read(
    await cloudFetch(`${CLOUD_ORIGIN}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(key && !keyInPath ? { authorization: `Bearer ${key}` } : {}),
        ...headers
      },
      body: typeof body === 'string' ? body : JSON.stringify(body)
    })
  )
}
