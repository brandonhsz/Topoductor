import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloudFetch, CLOUD_ORIGIN, freshCloudDatabasePerTest } from './cloud-test-server'
import { ConnectorHost } from './connector-host'
import { type FakeSlack, OWNER, PUBLIC_URL, SLACK_WEB, TEAM } from './fake-slack'
import { startFakeSlack, BOT } from './slack-test-setup'

freshCloudDatabasePerTest()

let slack: FakeSlack

beforeEach(() => {
  slack = startFakeSlack()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('workspace grants', () => {
  it('spends the pasted refresh token at once and keeps only its rotation', async () => {
    const host = await ConnectorHost.signIn()
    await host.hello()
    const pasted = slack.refreshToken()
    expect(
      (await host.call('POST', '/v1/connector/slack/grants', { v: 1, refreshToken: pasted })).json
    ).toEqual({ teamId: TEAM })
    // The pasted token is spent: Slack refuses it again.
    expect(
      (await host.call('POST', '/v1/connector/slack/grants', { v: 1, refreshToken: pasted })).json
    ).toEqual({ error: 'grant_expired' })
    expect(
      (await host.call('POST', '/v1/connector/slack/grants', { v: 1, refreshToken: 'xoxp-nope' }))
        .json
    ).toEqual({ error: 'invalid_request' })
    expect((await host.call('DELETE', `/v1/connector/slack/grants/${TEAM}`)).status).toBe(204)
    const setUp = await host.call('POST', '/v1/connector/bots/bot-1/slack/apps', {
      v: 1,
      teamId: TEAM
    })
    expect(setUp.json).toEqual({ error: 'grant_expired' })
  })

  it('is off without the secret key or public URL', async () => {
    delete process.env.TOPO_CLOUD_PUBLIC_URL
    const host = await ConnectorHost.signIn()
    const hello = await host.hello()
    expect(hello.json.features).not.toContain('slack.teams')
    expect(
      (
        await host.call('POST', '/v1/connector/slack/grants', {
          v: 1,
          refreshToken: slack.refreshToken()
        })
      ).json
    ).toEqual({ error: 'slack_unavailable' })
    // Sign in with Slack without its app: a bare 404, which the desktop reads as off.
    const connect = await host.call('POST', '/v1/connector/slack/connect', { v: 1 })
    expect(connect).toMatchObject({ status: 404, json: {} })
  })
})

describe('a bot’s own Slack app', () => {
  it('is made from the manifest, its events turned on, installed by the grant’s user', async () => {
    const host = await ConnectorHost.signIn()
    const hello = await host.hello({ bots: [BOT] })
    expect(hello.json.features).toEqual(
      expect.arrayContaining([
        'slack.teams',
        'actions',
        'refs',
        'triggers.people',
        'sends.mentioned'
      ])
    )
    expect((await host.call('GET', '/v1/connector/bots/bot-1/slack')).json).toEqual({
      state: 'not_created',
      teams: []
    })
    await host.call('POST', '/v1/connector/slack/grants', {
      v: 1,
      refreshToken: slack.refreshToken()
    })
    const setUp = await host.call('POST', '/v1/connector/bots/bot-1/slack/apps', {
      v: 1,
      teamId: TEAM
    })
    expect(setUp.status).toBe(200)
    const [create] = slack.callsTo('apps.manifest.create')
    const created = JSON.parse(create!.params.manifest!) as {
      display_information: { name: string }
      settings: Record<string, unknown>
    }
    expect(created.display_information.name).toBe('Ops')
    expect(created.settings.event_subscriptions).toBeUndefined()
    const app = slack.app(String(setUp.json.appId))
    const events = (
      app.manifest.settings as {
        event_subscriptions: { request_url: string; bot_events: string[] }
      }
    ).event_subscriptions
    expect(events.request_url).toMatch(/^http:\/\/cloud\.test\/v1\/slack\/events\/sa_/)
    expect(events.bot_events).toContain('app_mention')
    const authorize = new URL(String(setUp.json.authorizeUrl))
    expect(authorize.origin + authorize.pathname).toBe(`${SLACK_WEB}/oauth/v2/authorize`)
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${PUBLIC_URL}/v1/slack/oauth/callback`)
    expect(Number(setUp.json.expiresAt)).toBeGreaterThan(Date.now() + 29 * 60_000)
    expect((await host.call('GET', '/v1/connector/bots/bot-1/slack')).json).toMatchObject({
      state: 'created',
      teamId: TEAM,
      appId: app.appId
    })

    // Someone else approving the link installs nothing.
    const stranger = slack.approve(String(setUp.json.authorizeUrl), 'USTRANGER')
    const refused = await cloudFetch(
      `${CLOUD_ORIGIN}/v1/slack/oauth/callback?code=${stranger.code}&state=${stranger.state}`
    )
    expect(refused.status).toBe(403)
    expect((await host.call('GET', '/v1/connector/bots/bot-1/slack')).json).toMatchObject({
      state: 'created',
      oauthFailure: 'other_user'
    })

    const again = await host.call('POST', '/v1/connector/bots/bot-1/slack/apps', {
      v: 1,
      teamId: TEAM
    })
    expect(again.json.appId).toBe(app.appId)
    expect(slack.callsTo('apps.manifest.create')).toHaveLength(1)
    const { code, state } = slack.approve(String(again.json.authorizeUrl))
    // The first link was superseded.
    const stale = slack.approve(String(setUp.json.authorizeUrl))
    expect(
      (
        await cloudFetch(
          `${CLOUD_ORIGIN}/v1/slack/oauth/callback?code=${stale.code}&state=${stale.state}`
        )
      ).status
    ).toBe(400)
    expect(
      (await cloudFetch(`${CLOUD_ORIGIN}/v1/slack/oauth/callback?code=${code}&state=${state}`))
        .status
    ).toBe(200)
    const installed = await host.call('GET', '/v1/connector/bots/bot-1/slack')
    expect(installed.json).toEqual({
      state: 'installed',
      teamId: TEAM,
      appId: app.appId,
      botUserId: app.botUserId,
      installerUserId: OWNER,
      teamName: 'Acme',
      installerName: 'Olivia Owner',
      teams: [expect.objectContaining({ state: 'installed', teamId: TEAM })]
    })

    const members = await host.call('GET', '/v1/connector/bots/bot-1/slack/members?q=max')
    expect(members.json).toEqual({
      members: [{ id: 'UMEMBER', name: 'Max Member' }],
      complete: true
    })

    expect(
      (
        await host.call('PUT', '/v1/connector/bots/bot-1/avatar', {
          v: 1,
          kind: 'upload',
          version: '0123456789abcdef',
          png: Buffer.from('png').toString('base64')
        })
      ).status
    ).toBe(204)
    await host.call('PUT', '/v1/connector/bots/bot-1/avatar', {
      v: 1,
      kind: 'upload',
      version: '0123456789abcdef',
      png: Buffer.from('png').toString('base64')
    })
    expect(app.icon).toBe(1)

    expect((await host.call('DELETE', `/v1/connector/bots/bot-1/slack?team=${TEAM}`)).status).toBe(
      204
    )
    expect((await host.call('GET', '/v1/connector/bots/bot-1/slack')).json).toEqual({
      state: 'not_created',
      teams: []
    })
  })

  it('refuses a bot no hello of the caller lists', async () => {
    const host = await ConnectorHost.signIn()
    await host.hello()
    await host.call('POST', '/v1/connector/slack/grants', {
      v: 1,
      refreshToken: slack.refreshToken()
    })
    expect(
      (await host.call('POST', '/v1/connector/bots/nope/slack/apps', { v: 1, teamId: TEAM })).json
    ).toEqual({ error: 'unknown_bot' })
  })

  it('hands off: another account’s grant makes the app for the bot’s owner', async () => {
    const owner = await ConnectorHost.signIn()
    await owner.hello({ bots: [BOT] })
    const handOff = await owner.call('POST', '/v1/connector/bots/bot-1/slack/handoffs', {
      v: 1,
      teamId: TEAM
    })
    expect(handOff.status).toBe(200)
    const helper = await ConnectorHost.signIn()
    await helper.hello({ bots: [] })
    await helper.call('POST', '/v1/connector/slack/grants', {
      v: 1,
      refreshToken: slack.refreshToken(TEAM, 'UHELPER')
    })
    const redeemed = await helper.call('POST', '/v1/connector/slack/handoffs/redeem', {
      v: 1,
      code: handOff.json.code
    })
    expect(redeemed.json).toMatchObject({
      teamId: TEAM,
      appId: expect.any(String),
      authorizeUrl: expect.any(String)
    })
    expect(
      (
        await helper.call('POST', '/v1/connector/slack/handoffs/redeem', {
          v: 1,
          code: handOff.json.code
        })
      ).json
    ).toEqual({ error: 'handoff_expired' })
    const { code, state } = slack.approve(String(redeemed.json.authorizeUrl), 'UHELPER')
    expect(
      (await cloudFetch(`${CLOUD_ORIGIN}/v1/slack/oauth/callback?code=${code}&state=${state}`))
        .status
    ).toBe(200)
    expect((await owner.call('GET', '/v1/connector/bots/bot-1/slack')).json).toMatchObject({
      state: 'installed',
      installerUserId: 'UHELPER'
    })
  })
})
