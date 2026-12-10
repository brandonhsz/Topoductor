import { randomBytes } from 'node:crypto'
import { vi } from 'vitest'
import { slackSignature } from '../src/slack/slack-request-signature'
import { CLOUD_ORIGIN, cloudFetch } from './cloud-test-server'
import { answerAppManagementMethod } from './fake-slack-app-management'
import { OWNER, SLACK_API, TEAM, type FakeApp, type SlackCall } from './fake-slack-app-records'
import { answerBotMethod } from './fake-slack-bot-methods'

export {
  OWNER,
  SLACK_API,
  SLACK_WEB,
  TEAM,
  type FakeApp,
  type SlackCall
} from './fake-slack-app-records'
export const PUBLIC_URL = CLOUD_ORIGIN

/**
 * Slack's Web API as far as the connector uses it, in memory. Each method answers as Slack documents;
 * apps.manifest.update checks an events request URL with a signed url_verification, as Slack does.
 */
export class FakeSlack {
  calls: SlackCall[] = []
  refreshTokens = new Map<string, { teamId: string; userId: string }>()
  configTokens = new Map<string, { teamId: string; userId: string }>()
  apps = new Map<string, FakeApp>()
  installCodes = new Map<string, { clientId: string; installer: string; teamId: string }>()
  botTokens = new Map<string, FakeApp>()
  users = new Map<string, { name: string; isBot?: boolean }>([
    [OWNER, { name: 'Olivia Owner' }],
    ['UMEMBER', { name: 'Max Member' }],
    ['USTRANGER', { name: 'Sam Stranger' }]
  ])
  channels = new Map<string, { name: string; isMember: boolean; isPrivate?: boolean }>([
    ['C0GENERAL', { name: 'general', isMember: true }],
    ['C0DEPLOYS', { name: 'deploys', isMember: false }]
  ])
  posted: { channel: string; ts: string; text: string; threadTs?: string; blocks?: unknown }[] = []
  reactions: { channel: string; timestamp: string; name: string; removed?: boolean }[] = []
  history = new Map<string, { ts: string; user: string; text: string; thread_ts?: string }[]>()
  openid = new Map<string, Record<string, unknown>>()
  private seq = 1_712_000_000

  /** A config refresh token Slack would show the user who made it. */
  refreshToken(teamId = TEAM, userId = OWNER): string {
    const token = `xoxe-1-${randomBytes(8).toString('hex')}`
    this.refreshTokens.set(token, { teamId, userId })
    return token
  }

  /** What Slack hands the redirect when `installer` approves an app's install link. */
  approve(authorizeUrl: string, installer = OWNER): { code: string; state: string } {
    const url = new URL(authorizeUrl)
    const code = `code-${randomBytes(6).toString('hex')}`
    this.installCodes.set(code, {
      clientId: url.searchParams.get('client_id') ?? '',
      installer,
      teamId: url.searchParams.get('team') ?? TEAM
    })
    return { code, state: url.searchParams.get('state') ?? '' }
  }

  app(appId: string): FakeApp {
    const app = this.apps.get(appId)
    if (!app) {
      throw new Error(`no app ${appId}`)
    }
    return app
  }

  nextTs(): string {
    this.seq += 1
    return `${this.seq}.000100`
  }

  callsTo(method: string): SlackCall[] {
    return this.calls.filter((call) => call.method === method)
  }

  install(): void {
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
      this.fetch(new Request(input instanceof URL ? input.toString() : input, init))
    )
  }

  private async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (!url.href.startsWith(`${SLACK_API}/`)) {
      throw new Error(`unexpected fetch ${url.href}`)
    }
    const method = url.pathname.split('/').pop() ?? ''
    const form = await request.formData()
    const params: Record<string, string> = {}
    for (const [name, value] of form.entries()) {
      params[name] = typeof value === 'string' ? value : `<file ${value.size}>`
    }
    const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? null
    this.calls.push({ method, params, token })
    return Response.json(await this.answer(method, params, token))
  }

  private async answer(
    method: string,
    params: Record<string, string>,
    token: string | null
  ): Promise<Record<string, unknown>> {
    const managed = await answerAppManagementMethod(this, method, params, token)
    if (managed) {
      return managed
    }
    const app = token ? this.botTokens.get(token) : undefined
    if (!app) {
      return { ok: false, error: 'invalid_auth' }
    }
    return answerBotMethod(this, method, params)
  }

  /** A request Slack signs with the app's secret and sends to the cloud. */
  signedPost(
    app: FakeApp,
    url: string,
    body: string,
    headers: Record<string, string> = {},
    contentType = 'application/json'
  ) {
    const timestamp = String(Math.floor(Date.now() / 1000))
    return cloudFetch(url.replace(PUBLIC_URL, 'http://cloud.test'), {
      method: 'POST',
      headers: {
        'content-type': contentType,
        'x-slack-request-timestamp': timestamp,
        'x-slack-signature': slackSignature(app.signingSecret, timestamp, body),
        ...headers
      },
      body
    })
  }

  /** An Events API event_callback for the app, as Slack sends it. */
  sendEvent(
    app: FakeApp,
    event: Record<string, unknown>,
    eventId = `Ev${randomBytes(5).toString('hex')}`,
    headers: Record<string, string> = {}
  ) {
    const events = (app.manifest.settings as { event_subscriptions?: { request_url: string } })
      .event_subscriptions
    if (!events) {
      throw new Error('events are not on for this app')
    }
    const body = JSON.stringify({
      token: 'x',
      team_id: TEAM,
      api_app_id: app.appId,
      event: { event_ts: this.nextTs(), ...event },
      type: 'event_callback',
      event_id: eventId,
      event_time: Math.floor(Date.now() / 1000)
    })
    return this.signedPost(app, events.request_url, body, headers)
  }

  /** A button press on one of the app's messages. */
  press(app: FakeApp, payload: Record<string, unknown>) {
    const interactivity = (app.manifest.settings as { interactivity: { request_url: string } })
      .interactivity
    return this.signedPost(
      app,
      interactivity.request_url,
      new URLSearchParams({
        payload: JSON.stringify({ type: 'block_actions', team: { id: TEAM }, ...payload })
      }).toString(),
      {},
      'application/x-www-form-urlencoded'
    )
  }
}
