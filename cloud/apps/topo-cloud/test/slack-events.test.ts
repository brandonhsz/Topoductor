import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloudFetch, CLOUD_ORIGIN, freshCloudDatabasePerTest } from './cloud-test-server'
import { type FakeSlack, OWNER, PUBLIC_URL, TEAM } from './fake-slack'
import { startFakeSlack, installedBot, pollDeliveries } from './slack-test-setup'

freshCloudDatabasePerTest()

let slack: FakeSlack

beforeEach(() => {
  slack = startFakeSlack()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('events', () => {
  it('answers url_verification and refuses an unsigned or stale request', async () => {
    const { app } = await installedBot(slack)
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
    const { host, app } = await installedBot(slack)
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
    const { host, app } = await installedBot(slack)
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
    const { host, app } = await installedBot(slack)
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
    const { host, app } = await installedBot(slack, { features: ['answer', 'cancel', 'trigger'] })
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
    const { host, app } = await installedBot(slack, {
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
    const { host, app } = await installedBot(slack, {
      features: ['answer', 'trigger'],
      triggers: rules
    })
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
