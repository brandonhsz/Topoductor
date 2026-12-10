import { randomBytes } from 'node:crypto'
import { vi } from 'vitest'
import { slackSignature } from '../src/slack/slack-request-signature'
import { CLOUD_ORIGIN, cloudFetch } from './cloud-test-server'

export const SLACK_API = 'https://slack.test/api'
export const SLACK_WEB = 'https://slack.test'
export const PUBLIC_URL = CLOUD_ORIGIN
export const TEAM = 'T0TEAM'
export const OWNER = 'UOWNER'

type FakeApp = {
  appId: string
  clientId: string
  clientSecret: string
  signingSecret: string
  manifest: Record<string, unknown>
  botUserId: string
  botToken?: string
  icon?: number
}

export type SlackCall = { method: string; params: Record<string, string>; token: string | null }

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

  private configUser(token: string | null) {
    return token ? this.configTokens.get(token) : undefined
  }

  private botApp(token: string | null) {
    return token ? this.botTokens.get(token) : undefined
  }

  private async answer(
    method: string,
    params: Record<string, string>,
    token: string | null
  ): Promise<Record<string, unknown>> {
    switch (method) {
      case 'tooling.tokens.rotate': {
        const owner = this.refreshTokens.get(params.refresh_token ?? '')
        if (!owner) {
          return { ok: false, error: 'invalid_refresh_token' }
        }
        this.refreshTokens.delete(params.refresh_token ?? '')
        const access = `xoxe.xoxp-${randomBytes(8).toString('hex')}`
        this.configTokens.set(access, owner)
        const next = this.refreshToken(owner.teamId, owner.userId)
        const now = Math.floor(Date.now() / 1000)
        return {
          ok: true,
          token: access,
          refresh_token: next,
          team_id: owner.teamId,
          user_id: owner.userId,
          iat: now,
          exp: now + 43_200
        }
      }
      case 'apps.manifest.create': {
        if (!this.configUser(token)) {
          return { ok: false, error: 'invalid_auth' }
        }
        const manifest = JSON.parse(params.manifest ?? '{}') as Record<string, unknown>
        const app: FakeApp = {
          appId: `A${randomBytes(4).toString('hex').toUpperCase()}`,
          clientId: `${Date.now()}.${randomBytes(3).toString('hex')}`,
          clientSecret: randomBytes(16).toString('hex'),
          signingSecret: randomBytes(16).toString('hex'),
          manifest,
          botUserId: `UBOT${randomBytes(3).toString('hex').toUpperCase()}`
        }
        this.apps.set(app.appId, app)
        return {
          ok: true,
          app_id: app.appId,
          credentials: {
            client_id: app.clientId,
            client_secret: app.clientSecret,
            verification_token: 'unused',
            signing_secret: app.signingSecret
          },
          oauth_authorize_url: `${SLACK_WEB}/oauth/v2/authorize?client_id=${app.clientId}`
        }
      }
      case 'apps.manifest.update': {
        const app = this.apps.get(params.app_id ?? '')
        if (!this.configUser(token) || !app) {
          return { ok: false, error: app ? 'invalid_auth' : 'app_not_found' }
        }
        const manifest = JSON.parse(params.manifest ?? '{}') as Record<string, unknown>
        const settings = manifest.settings as { event_subscriptions?: { request_url: string } }
        const requestUrl = settings.event_subscriptions?.request_url
        if (requestUrl) {
          const challenge = randomBytes(8).toString('hex')
          const answered = await this.signedPost(
            app,
            requestUrl,
            JSON.stringify({ token: 'x', challenge, type: 'url_verification' })
          )
          const body = (await answered.json().catch(() => ({}))) as { challenge?: string }
          if (body.challenge !== challenge) {
            return {
              ok: false,
              error: 'invalid_manifest',
              errors: [{ message: 'request_url did not answer the challenge' }]
            }
          }
        }
        app.manifest = manifest
        return { ok: true, app_id: app.appId, permissions_updated: false }
      }
      case 'apps.icon.set': {
        const app = this.apps.get(params.app_id ?? '')
        if (!app || !this.configUser(token)) {
          return { ok: false, error: 'invalid_auth' }
        }
        app.icon = (app.icon ?? 0) + 1
        return { ok: true }
      }
      case 'oauth.v2.access': {
        const install = this.installCodes.get(params.code ?? '')
        const app = [...this.apps.values()].find((entry) => entry.clientId === params.client_id)
        if (
          !install ||
          !app ||
          app.clientSecret !== params.client_secret ||
          install.clientId !== app.clientId
        ) {
          return { ok: false, error: 'invalid_code' }
        }
        this.installCodes.delete(params.code ?? '')
        app.botToken = `xoxb-${randomBytes(8).toString('hex')}`
        this.botTokens.set(app.botToken, app)
        this.users.set(app.botUserId, { name: 'bot', isBot: true })
        return {
          ok: true,
          access_token: app.botToken,
          token_type: 'bot',
          scope: 'chat:write',
          bot_user_id: app.botUserId,
          app_id: app.appId,
          team: { id: install.teamId, name: 'Acme' },
          authed_user: { id: install.installer }
        }
      }
      case 'openid.connect.token': {
        const claims = this.openid.get(params.code ?? '')
        return claims
          ? {
              ok: true,
              access_token: `xoxp-oidc-${params.code}`,
              token_type: 'Bearer',
              id_token: `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`
            }
          : { ok: false, error: 'invalid_code' }
      }
      case 'openid.connect.userInfo': {
        const claims = this.openid.get((token ?? '').replace('xoxp-oidc-', ''))
        return claims ? { ok: true, ...claims } : { ok: false, error: 'invalid_auth' }
      }
    }
    const app = this.botApp(token)
    if (!app) {
      return { ok: false, error: 'invalid_auth' }
    }
    switch (method) {
      case 'users.info': {
        const user = this.users.get(params.user ?? '')
        return user
          ? {
              ok: true,
              user: {
                id: params.user,
                name: user.name.split(' ')[0]?.toLowerCase(),
                real_name: user.name,
                profile: {
                  display_name: user.name,
                  image_192: `https://avatars.slack.test/${params.user}.png`
                }
              }
            }
          : { ok: false, error: 'user_not_found' }
      }
      case 'users.list':
        return {
          ok: true,
          members: [...this.users.entries()].map(([id, user]) => ({
            id,
            name: user.name.toLowerCase(),
            real_name: user.name,
            is_bot: user.isBot === true,
            profile: { display_name: user.name }
          })),
          response_metadata: { next_cursor: '' }
        }
      case 'chat.postMessage':
      case 'chat.postEphemeral': {
        const ts = this.nextTs()
        this.posted.push({
          channel: params.channel ?? '',
          ts,
          text: params.markdown_text ?? params.text ?? '',
          ...(params.thread_ts ? { threadTs: params.thread_ts } : {}),
          ...(params.blocks ? { blocks: JSON.parse(params.blocks) } : {})
        })
        return {
          ok: true,
          channel: params.channel,
          ts,
          ...(method === 'chat.postEphemeral' ? { message_ts: ts } : {})
        }
      }
      case 'chat.update':
        this.posted.push({
          channel: params.channel ?? '',
          ts: params.ts ?? '',
          text: `edited: ${params.text ?? ''}`
        })
        return { ok: true, channel: params.channel, ts: params.ts }
      case 'chat.delete':
        return { ok: true, channel: params.channel, ts: params.ts }
      case 'reactions.add':
      case 'reactions.remove':
        this.reactions.push({
          channel: params.channel ?? '',
          timestamp: params.timestamp ?? '',
          name: params.name ?? '',
          ...(method === 'reactions.remove' ? { removed: true } : {})
        })
        return { ok: true }
      case 'conversations.open':
        return { ok: true, channel: { id: `D${(params.users ?? '').slice(1)}` } }
      case 'conversations.info': {
        const channel = this.channels.get(params.channel ?? '')
        return channel
          ? {
              ok: true,
              channel: {
                id: params.channel,
                name: channel.name,
                is_member: channel.isMember,
                is_private: channel.isPrivate === true
              }
            }
          : { ok: false, error: 'channel_not_found' }
      }
      case 'conversations.join': {
        const channel = this.channels.get(params.channel ?? '')
        if (channel) {
          channel.isMember = true
        }
        return { ok: true, channel: { id: params.channel } }
      }
      case 'conversations.list':
        return {
          ok: true,
          channels: [...this.channels.entries()].map(([id, channel]) => ({
            id,
            name: channel.name
          })),
          response_metadata: { next_cursor: '' }
        }
      case 'conversations.history':
        return {
          ok: true,
          messages: (this.history.get(params.channel ?? '') ?? []).toReversed(),
          has_more: false
        }
      case 'conversations.replies':
        return {
          ok: true,
          messages: (this.history.get(params.channel ?? '') ?? []).filter(
            (message) => message.ts === params.ts || message.thread_ts === params.ts
          )
        }
      default:
        return { ok: false, error: 'unknown_method' }
    }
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
