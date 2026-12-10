import { ConnectorDeliverySchema } from '@topo-cloud/connector-contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloudFetch, CLOUD_ORIGIN, useFreshCloudDatabase } from './cloud-test-server'
import { ConnectorHost, testBot, useConnectorTestEnv } from './connector-host'
import { FakeSlack, OWNER, PUBLIC_URL, SLACK_API, SLACK_WEB, TEAM } from './fake-slack'

useFreshCloudDatabase()

let slack: FakeSlack

beforeEach(() => {
  useConnectorTestEnv()
  process.env.TOPO_CLOUD_PUBLIC_URL = PUBLIC_URL
  process.env.SLACK_API_URL = SLACK_API
  process.env.SLACK_WEB_URL = SLACK_WEB
  delete process.env.TOPO_CLOUD_SLACK
  delete process.env.SLACK_CLIENT_ID
  delete process.env.SLACK_CLIENT_SECRET
  slack = new FakeSlack()
  slack.install()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const BOT = testBot('bot-1', { name: 'Ops', members: ['UMEMBER'] })

/** A host whose bot has its own installed Slack app; the fake's app and the event channel. */
async function installedBot(hello: Record<string, unknown> = {}) {
  const host = await ConnectorHost.signIn()
  await host.hello({ bots: [BOT], ...hello })
  expect(
    (
      await host.call('POST', '/v1/connector/slack/grants', {
        v: 1,
        refreshToken: slack.refreshToken()
      })
    ).json
  ).toEqual({ teamId: TEAM })
  const setUp = await host.call('POST', '/v1/connector/bots/bot-1/slack/apps', {
    v: 1,
    teamId: TEAM
  })
  expect(setUp.status).toBe(200)
  const appId = String(setUp.json.appId)
  const { code, state } = slack.approve(String(setUp.json.authorizeUrl))
  const callback = await cloudFetch(
    `${CLOUD_ORIGIN}/v1/slack/oauth/callback?code=${code}&state=${state}`
  )
  expect(callback.status).toBe(200)
  return { host, app: slack.app(appId), appId }
}

async function pollDeliveries(host: ConnectorHost) {
  const polled = await host.poll()
  expect(polled.status).toBe(200)
  const deliveries = polled.json.deliveries as Record<string, unknown>[]
  for (const delivery of deliveries) {
    expect(ConnectorDeliverySchema.safeParse(delivery).success).toBe(true)
  }
  return deliveries
}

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

describe('events', () => {
  it('answers url_verification and refuses an unsigned or stale request', async () => {
    const { app } = await installedBot()
    const events = (app.manifest.settings as { event_subscriptions: { request_url: string } })
      .event_subscriptions
    const forged = await cloudFetch(events.request_url.replace(PUBLIC_URL, CLOUD_ORIGIN), {
      method: 'POST',
      headers: {
        'x-slack-request-timestamp': String(Math.floor(Date.now() / 1000)),
        'x-slack-signature': 'v0=00'
      },
      body: JSON.stringify({ type: 'url_verification', challenge: 'c' })
    })
    expect(forged.status).toBe(401)
    const verified = await slack.signedPost(
      app,
      events.request_url,
      JSON.stringify({ type: 'url_verification', challenge: 'abc' })
    )
    expect(await verified.json()).toEqual({ challenge: 'abc' })
  })

  it('a mention starts a chat for the thread; a reply there is a send; a retry runs once', async () => {
    const { host, app } = await installedBot()
    const ts = slack.nextTs()
    expect(
      (
        await slack.sendEvent(
          app,
          {
            type: 'app_mention',
            user: OWNER,
            text: `<@${app.botUserId}> summarize this`,
            ts,
            channel: 'C0GENERAL'
          },
          'EvMENTION'
        )
      ).status
    ).toBe(200)
    // Slack's retry of the same event id.
    await slack.sendEvent(
      app,
      {
        type: 'app_mention',
        user: OWNER,
        text: `<@${app.botUserId}> summarize this`,
        ts,
        channel: 'C0GENERAL'
      },
      'EvMENTION',
      { 'x-slack-retry-num': '1', 'x-slack-retry-reason': 'http_timeout' }
    )
    const [start, ...rest] = await pollDeliveries(host)
    expect(rest).toEqual([])
    const externalId = `${TEAM}:C0GENERAL:${ts}:${app.botUserId}`
    expect(start).toMatchObject({
      kind: 'start',
      conversation: { source: 'slack', externalId },
      agent: 'claude',
      prompt: 'summarize this',
      mentioned: true,
      asker: {
        userId: OWNER,
        name: 'Olivia Owner',
        role: 'owner',
        place: { kind: 'channel', id: 'C0GENERAL' },
        text: 'summarize this',
        messageRef: `slack:${TEAM}:C0GENERAL:${ts}:${ts}`
      }
    })
    expect(JSON.parse(Buffer.from(String(start!.placeId), 'base64url').toString())).toEqual([
      'bot',
      'bot-1'
    ])
    expect(slack.reactions).toContainEqual({ channel: 'C0GENERAL', timestamp: ts, name: 'eyes' })
    await host.ack([
      { deliveryId: start!.deliveryId, step: 'done', result: { outcome: 'accepted' } }
    ])

    // The answer goes to the thread, once per replyId.
    const reply = {
      v: 1,
      replyId: 'reply-1',
      conversation: { source: 'slack', externalId },
      turnId: Date.now(),
      text: '**Done.**'
    }
    const posted = await host.call('POST', '/v1/connector/replies', reply)
    expect(posted.json).toEqual({ status: 'posted', messageId: expect.any(String) })
    expect((await host.call('POST', '/v1/connector/replies', reply)).json).toEqual(posted.json)
    expect(slack.callsTo('chat.postMessage')).toHaveLength(1)
    expect(slack.callsTo('chat.postMessage')[0]!.params).toMatchObject({
      channel: 'C0GENERAL',
      thread_ts: ts,
      markdown_text: '**Done.**'
    })

    // A member's reply in the thread, no mention: a send to the same chat.
    await slack.sendEvent(app, {
      type: 'message',
      channel_type: 'channel',
      user: 'UMEMBER',
      text: 'and the costs?',
      ts: slack.nextTs(),
      thread_ts: ts,
      channel: 'C0GENERAL'
    })
    const [send] = await pollDeliveries(host)
    expect(send).toMatchObject({
      kind: 'send',
      conversation: { externalId },
      text: 'and the costs?',
      asker: { role: 'member', userId: 'UMEMBER' }
    })
    expect(send!.mentioned).toBeUndefined()

    // A reply elsewhere, in a thread the bot was never asked in, is no one's.
    await slack.sendEvent(app, {
      type: 'message',
      channel_type: 'channel',
      user: OWNER,
      text: 'unrelated',
      ts: slack.nextTs(),
      thread_ts: '1.000000',
      channel: 'C0GENERAL'
    })
    expect(await pollDeliveries(host)).toEqual([])
  })

  it('a DM starts a chat of its own; a bare mention is marked', async () => {
    const { host, app } = await installedBot()
    await slack.sendEvent(app, {
      type: 'message',
      channel_type: 'im',
      user: OWNER,
      text: 'hello',
      ts: slack.nextTs(),
      channel: 'D0OWNER'
    })
    const [dm] = await pollDeliveries(host)
    expect(dm).toMatchObject({
      kind: 'start',
      conversation: { externalId: `${TEAM}:D0OWNER:D0OWNER:${app.botUserId}` },
      asker: { place: { kind: 'direct_message' } }
    })
    await slack.sendEvent(app, {
      type: 'app_mention',
      user: OWNER,
      text: `<@${app.botUserId}>`,
      ts: slack.nextTs(),
      channel: 'C0GENERAL'
    })
    const [bare] = await pollDeliveries(host)
    expect(bare).toMatchObject({
      kind: 'start',
      bareMention: true,
      prompt: '(mentioned you with no message)'
    })
  })

  it('someone the bot doesn’t take gets Request access, which the owner reviews in Topo', async () => {
    const { host, app } = await installedBot()
    await slack.sendEvent(app, {
      type: 'app_mention',
      user: 'USTRANGER',
      text: `<@${app.botUserId}> hi`,
      ts: slack.nextTs(),
      channel: 'C0GENERAL'
    })
    expect(await pollDeliveries(host)).toEqual([])
    const offer = slack.posted.at(-1)!
    expect(offer.text).toContain('Only the people')
    const pressed = await slack.press(app, {
      user: { id: 'USTRANGER' },
      channel: { id: 'C0GENERAL' },
      actions: [{ action_id: 'topo_request_access', value: 'bot-1' }]
    })
    expect(pressed.status).toBe(200)
    const ownerDm = slack.posted.find((post) => post.text.includes('orca://bot/access-request?t='))!
    expect(ownerDm.channel).toBe(`D${OWNER.slice(1)}`)
    const token = /t=([A-Za-z0-9_-]{43})/.exec(ownerDm.text)![1]
    const listed = await host.call('GET', '/v1/connector/access-requests')
    expect(listed.json.requests).toEqual([
      expect.objectContaining({
        botId: 'bot-1',
        source: 'slack',
        workspaceId: TEAM,
        requester: expect.objectContaining({ id: 'USTRANGER', name: 'Sam Stranger' })
      })
    ])
    const redeemed = await host.call('POST', '/v1/connector/access-requests/redeem', {
      v: 1,
      token,
      botIds: ['bot-1']
    })
    expect(redeemed.json.requester).toMatchObject({ id: 'USTRANGER' })
    expect(
      (await host.call('POST', '/v1/connector/access-requests/redeem', { v: 1, token })).status
    ).toBe(409)
    const decided = await host.call(
      'POST',
      `/v1/connector/access-requests/${String(redeemed.json.requestId)}/decision`,
      { v: 1, decision: 'granted' }
    )
    expect(decided.status).toBe(204)
    expect((await host.call('GET', '/v1/connector/access-requests')).json).toEqual({
      requests: [],
      granted: [expect.objectContaining({ requestId: redeemed.json.requestId })]
    })
  })

  it('a prompt posts an approval card; the owner’s press answers it on the host', async () => {
    const { host, app } = await installedBot({ features: ['answer', 'cancel', 'trigger'] })
    const ts = slack.nextTs()
    await slack.sendEvent(app, {
      type: 'app_mention',
      user: OWNER,
      text: `<@${app.botUserId}> deploy`,
      ts,
      channel: 'C0GENERAL'
    })
    const [start] = await pollDeliveries(host)
    const conversation = start!.conversation
    const prompt = {
      kind: 'approval',
      promptId: 'p-1',
      tool: 'Bash',
      summary: 'pnpm deploy',
      options: [
        { id: 'allow', label: 'Allow' },
        { id: 'deny', label: 'Deny' }
      ]
    }
    const events = await host.call('POST', '/v1/connector/events', {
      v: 1,
      helloRev: host.helloRev,
      seq: 0,
      events: [{ kind: 'prompt', conversation, paneKey: 'pane-1', prompt }]
    })
    expect(events.status).toBe(204)
    const card = slack.posted.find((post) => post.blocks !== undefined)!
    expect(card).toMatchObject({ channel: 'C0GENERAL', threadTs: ts })
    expect(JSON.stringify(card.blocks)).toContain('Allow')
    // A stranger can't answer.
    await slack.press(app, {
      user: { id: 'USTRANGER' },
      container: { channel_id: 'C0GENERAL', message_ts: card.ts },
      actions: [{ action_id: 'topo_answer_0', value: 'allow' }]
    })
    expect(await pollDeliveries(host)).toEqual([])
    await slack.press(app, {
      user: { id: OWNER },
      container: { channel_id: 'C0GENERAL', message_ts: card.ts },
      actions: [{ action_id: 'topo_answer_0', value: 'allow' }]
    })
    const [answer] = await pollDeliveries(host)
    expect(answer).toMatchObject({
      kind: 'answer',
      conversation,
      promptId: 'p-1',
      optionId: 'allow'
    })
    expect(slack.posted.at(-1)!.text).toContain('chose *Allow*')
  })

  it('matches a whole workspace as a rule’s place (places)', async () => {
    const rule = (id: string, team: string) => ({
      id,
      automationId: `a-${id}`,
      botId: 'bot-1',
      source: 'slack',
      event: 'message',
      in: [`slack:${team}:workspace`],
      graceMinutes: 5
    })
    const { host, app } = await installedBot({
      features: ['answer', 'trigger'],
      triggers: [rule('r-here', TEAM), rule('r-elsewhere', 'TOTHER')]
    })
    await slack.sendEvent(app, {
      type: 'message',
      channel_type: 'channel',
      user: OWNER,
      text: 'anything',
      ts: slack.nextTs(),
      channel: 'C0DEPLOYS'
    })
    const deliveries = await pollDeliveries(host)
    expect(deliveries.map((delivery) => delivery.triggerId)).toEqual(['r-here'])
  })

  it('matches each host’s rules: in=, contains=, except= and on=mine', async () => {
    const rules = [
      {
        id: 'r-msg',
        automationId: 'a-1',
        botId: 'bot-1',
        source: 'slack',
        event: 'message',
        in: [`slack:${TEAM}:C0DEPLOYS`],
        textContains: 'deploy',
        exceptFrom: ['UMEMBER'],
        graceMinutes: 30,
        inThread: true
      },
      {
        id: 'r-react',
        automationId: 'a-2',
        botId: 'bot-1',
        source: 'slack',
        event: 'reaction',
        onOwnerMessage: true,
        from: ['UMEMBER'],
        graceMinutes: 5
      }
    ]
    const { host, app } = await installedBot({ features: ['answer', 'trigger'], triggers: rules })
    const ts = slack.nextTs()
    await slack.sendEvent(app, {
      type: 'message',
      channel_type: 'channel',
      user: OWNER,
      text: 'Deploy is done',
      ts,
      channel: 'C0DEPLOYS'
    })
    await slack.sendEvent(app, {
      type: 'message',
      channel_type: 'channel',
      user: 'UMEMBER',
      text: 'deploy again',
      ts: slack.nextTs(),
      channel: 'C0DEPLOYS'
    })
    await slack.sendEvent(app, {
      type: 'message',
      channel_type: 'channel',
      user: OWNER,
      text: 'deploy',
      ts: slack.nextTs(),
      channel: 'C0GENERAL'
    })
    await slack.sendEvent(app, {
      type: 'reaction_added',
      user: 'UMEMBER',
      reaction: 'tada',
      item_user: OWNER,
      item: { type: 'message', channel: 'C0GENERAL', ts }
    })
    await slack.sendEvent(app, {
      type: 'reaction_added',
      user: 'UMEMBER',
      reaction: 'tada',
      item_user: 'USTRANGER',
      item: { type: 'message', channel: 'C0GENERAL', ts }
    })
    const deliveries = await pollDeliveries(host)
    expect(deliveries).toHaveLength(2)
    expect(deliveries[0]).toMatchObject({
      kind: 'trigger',
      automationId: 'a-1',
      triggerId: 'r-msg',
      botId: 'bot-1',
      inThread: true,
      conversation: { source: 'slack', externalId: `${TEAM}:C0DEPLOYS:${ts}:${app.botUserId}` },
      event: {
        actorId: OWNER,
        fromOwner: true,
        text: 'Deploy is done',
        subject: `slack:${TEAM}:C0DEPLOYS:${ts}`,
        key: `${TEAM}:C0DEPLOYS:${ts}`
      }
    })
    expect(deliveries[1]).toMatchObject({
      kind: 'trigger',
      triggerId: 'r-react',
      event: { actorId: 'UMEMBER', onOwnerMessage: true, text: ':tada:' }
    })
  })
})

describe('the bot’s verbs', () => {
  it('posts, reacts, reads, finds and checks as the bot', async () => {
    const { host } = await installedBot()
    const act = (verb: string, ref: string | undefined, args: Record<string, unknown> = {}) =>
      host.call('POST', '/v1/connector/actions', {
        v: 1,
        botId: 'bot-1',
        verb,
        ...(ref ? { ref } : {}),
        args
      })

    const capabilities = await act('capabilities', undefined)
    expect(capabilities.json).toMatchObject({
      ok: true,
      result: {
        sources: [{ source: 'slack', workspace: { ref: `slack:${TEAM}:workspace`, label: 'Acme' } }]
      }
    })

    const found = await act('find', '#general')
    expect(found.json).toEqual({
      ok: true,
      result: {
        matches: [
          { ref: `slack:${TEAM}:C0GENERAL`, label: '#general', key: 'C0GENERAL', exact: true }
        ]
      }
    })
    // A bare name no source claims is looked up in every source; refs (of=place) mark exact ones.
    expect((await act('find', 'general', { of: 'place' })).json).toEqual(found.json)

    const places = await act('places', undefined)
    expect(places.json).toMatchObject({
      ok: true,
      result: {
        workspaces: [
          {
            source: 'slack',
            ref: `slack:${TEAM}:workspace`,
            label: 'Acme',
            places: expect.arrayContaining([
              { ref: `slack:${TEAM}:C0GENERAL`, label: '#general', key: 'C0GENERAL', exact: true }
            ])
          }
        ]
      }
    })
    expect((await act('find', `slack:${TEAM}:workspace`, { of: 'place' })).json).toEqual({
      ok: true,
      result: { matches: [{ ref: `slack:${TEAM}:workspace`, label: 'Acme', exact: true }] }
    })
    expect((await act('find', 'slack:TOTHER:workspace')).json).toMatchObject({
      ok: false,
      refusal: 'not_installed'
    })

    const person = await act('find', '@max member')
    expect(person.json).toMatchObject({
      ok: true,
      result: { matches: [{ ref: `slack:${TEAM}:user:UMEMBER`, exact: true }] }
    })

    const checked = await act('check', '#deploys', { join: true })
    expect(checked.json).toMatchObject({
      ok: true,
      result: { access: { member: true, joined: true } }
    })

    const posted = await act('post', `slack:${TEAM}:C0GENERAL`, {
      text: 'Shipped',
      postId: 'post-1'
    })
    expect(posted.json).toMatchObject({ ok: true, result: { target: { label: '#general' } } })
    const ref = String((posted.json.result as { target: { ref: string } }).target.ref)
    expect(
      (await act('post', `slack:${TEAM}:C0GENERAL`, { text: 'Shipped', postId: 'post-1' })).json
    ).toEqual(posted.json)
    expect(slack.callsTo('chat.postMessage')).toHaveLength(1)

    expect((await act('react', ref, { emoji: '👍' })).json).toMatchObject({ ok: true })
    expect(slack.reactions.at(-1)).toMatchObject({ channel: 'C0GENERAL', name: '+1' })

    slack.history.set('C0GENERAL', [
      { ts: '1712000001.000100', user: OWNER, text: 'first' },
      { ts: '1712000002.000100', user: 'UMEMBER', text: 'second' }
    ])
    const read = await act('read', `slack:${TEAM}:C0GENERAL`, { limit: 10 })
    expect(read.json).toMatchObject({
      ok: true,
      result: {
        messages: [
          { author: 'Olivia Owner', text: 'first' },
          { author: 'Max Member', text: 'second' }
        ]
      }
    })

    const dm = await act('post', `slack:${TEAM}:user:UMEMBER`, { text: 'hi', postId: 'post-dm' })
    expect(dm.json).toMatchObject({ ok: true })
    expect(slack.callsTo('chat.postMessage').at(-1)!.params.channel).toBe('DMEMBER')

    expect((await act('find', 'x', { search: { text: 'q' } })).json).toMatchObject({
      ok: false,
      refusal: 'unsupported'
    })
    expect(
      (
        await host.call('POST', '/v1/connector/actions', {
          v: 1,
          botId: 'other',
          verb: 'read',
          ref: 'x',
          args: {}
        })
      ).json
    ).toMatchObject({ ok: false, refusal: 'unknown_bot' })

    const botPost = await host.call('POST', '/v1/connector/bots/bot-1/posts', {
      v: 1,
      postId: 'auto-1',
      channelId: 'C0GENERAL',
      text: 'Nightly report'
    })
    expect(botPost.status).toBe(204)
    expect(slack.callsTo('chat.postMessage').at(-1)!.params.markdown_text).toBe('Nightly report')
  })
})

describe('Sign in with Slack', () => {
  it('links the person the trip proved to the account that started it', async () => {
    process.env.SLACK_CLIENT_ID = 'signin.client'
    process.env.SLACK_CLIENT_SECRET = 'signin-secret'
    const host = await ConnectorHost.signIn()
    await host.hello()
    const started = await host.call('POST', '/v1/connector/slack/connect', {
      v: 1,
      loopbackPort: 49_152,
      loopbackNonce: 'n'.repeat(43)
    })
    const authorize = new URL(String(started.json.authorizeUrl))
    expect(authorize.pathname).toBe('/openid/connect/authorize')
    slack.openid.set('oidc-code', {
      sub: 'ULINKED',
      'https://slack.com/user_id': 'ULINKED',
      'https://slack.com/team_id': TEAM,
      'https://slack.com/team_name': 'Acme',
      name: 'Lin Ked',
      email: 'lin@example.test',
      nonce: authorize.searchParams.get('nonce')
    })
    const back = await cloudFetch(
      `${CLOUD_ORIGIN}/v1/slack/connect/callback?code=oidc-code&state=${authorize.searchParams.get('state')}`
    )
    expect(back.status).toBe(302)
    const done = new URL(back.headers.get('location')!)
    expect(done.origin + done.pathname).toBe('http://127.0.0.1:49152/connector/done')
    expect(done.searchParams.get('n')).toBe('n'.repeat(43))
    const other = await ConnectorHost.signIn()
    expect(
      (
        await other.call('POST', '/v1/connector/slack/connect/redeem', {
          v: 1,
          result: done.searchParams.get('r')
        })
      ).json
    ).toEqual({ error: 'wrong_account' })
    const redeemed = await host.call('POST', '/v1/connector/slack/connect/redeem', {
      v: 1,
      result: done.searchParams.get('r')
    })
    expect(redeemed.json).toEqual({
      identity: {
        userId: 'ULINKED',
        name: 'Lin Ked',
        handle: 'Lin Ked',
        email: 'lin@example.test'
      },
      workspace: { id: TEAM, name: 'Acme', urlKey: '' },
      install: 'none'
    })
    expect((await host.call('GET', '/v1/connector/links')).json).toEqual({
      links: [
        {
          source: 'slack',
          workspaceId: TEAM,
          workspaceName: 'Acme',
          userId: 'ULINKED',
          name: 'Lin Ked',
          linkedAt: expect.any(Number)
        }
      ]
    })
    expect((await host.call('DELETE', `/v1/connector/links/slack/${TEAM}/ULINKED`)).status).toBe(
      204
    )
    expect((await host.call('DELETE', `/v1/connector/links/slack/${TEAM}/ULINKED`)).json).toEqual({
      error: 'not_linked'
    })
  })
})
