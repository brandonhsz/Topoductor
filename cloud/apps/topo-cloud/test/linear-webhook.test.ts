import {
  ConnectorAccessRequestListSchema,
  ConnectorActionResponseSchema,
  ConnectorDeliverySchema,
  ConnectorReplyResponseSchema,
  type ConnectorDelivery
} from '@topo-cloud/connector-contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { freshCloudDatabasePerTest } from './cloud-test-server'
import { ConnectorHost, setConnectorTestEnv } from './connector-host'
import { FakeLinear, useLinearEnv, type FakeLinearIssue, type FakeLinearUser } from './fake-linear'
import { connectLinear, installedWorkspace, linearBot, linearRule } from './linear-test-setup'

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

async function deliveries(host: ConnectorHost): Promise<ConnectorDelivery[]> {
  const polled = await host.poll()
  return (polled.json.deliveries as unknown[]).map((delivery) =>
    ConnectorDeliverySchema.parse(delivery)
  )
}

function sessionEvent(
  issue: FakeLinearIssue,
  creator: FakeLinearUser,
  body: string,
  overrides: Record<string, unknown> = {}
) {
  return {
    type: 'AgentSessionEvent',
    action: 'created',
    appUserId: fake.appUser.id,
    oauthClientId: 'client',
    promptContext: `<issue identifier="${issue.identifier}"><title>${issue.title}</title></issue>`,
    agentSession: {
      id: 'session-1',
      url: `https://linear.app/globex/issue/${issue.identifier}#agent-session-1`,
      status: 'pending',
      creatorId: creator.id,
      creator: {
        id: creator.id,
        name: creator.name,
        email: creator.email,
        url: 'https://linear.app/x'
      },
      issue: {
        id: issue.id,
        identifier: issue.identifier,
        title: issue.title,
        url: issue.url,
        teamId: issue.team.id,
        team: issue.team
      },
      comment: { id: 'comment-1', body }
    },
    ...overrides
  }
}

describe('the Linear webhook', () => {
  it('refuses a bad signature, a stale timestamp, and takes a delivery once', async () => {
    await installedWorkspace(fake)
    const forged = await fake.sendWebhook({ type: 'Issue', action: 'create' }, { secret: 'wrong' })
    expect(forged.status).toBe(401)
    const stale = await fake.sendWebhook(
      { type: 'Issue', action: 'create' },
      { timestamp: Date.now() - 10 * 60_000 }
    )
    expect(stale.status).toBe(401)
    const first = await fake.sendWebhook(
      { type: 'Comment', action: 'remove' },
      { deliveryId: 'd-1' }
    )
    expect(await first.json()).toEqual({ status: 'ok' })
    const again = await fake.sendWebhook(
      { type: 'Comment', action: 'remove' },
      { deliveryId: 'd-1' }
    )
    expect(await again.json()).toEqual({ status: 'duplicate' })
  })
})

describe('asking a bot in Linear', () => {
  it('starts the named bot for its owner, says it’s on it, and posts its reply in the session', async () => {
    const { host, owner } = await installedWorkspace(fake)
    await host.hello({ bots: [linearBot(fake)] })
    const issue = fake.issue()
    const answer = await fake.sendWebhook(
      sessionEvent(issue, owner, '@topo reviewer please look at this')
    )
    expect(answer.status).toBe(200)

    const [start] = await deliveries(host)
    expect(start).toMatchObject({
      kind: 'start',
      conversation: { source: 'linear', externalId: 'linear-session:session-1' },
      agent: 'claude',
      placeId: Buffer.from(JSON.stringify(['bot', 'bot-1'])).toString('base64url'),
      mentioned: true,
      asker: {
        userId: owner.id,
        name: 'Olive Owner',
        role: 'owner',
        place: { kind: 'issue', id: issue.identifier },
        text: '@topo reviewer please look at this',
        context: [{ kind: 'issue', text: expect.stringContaining(issue.identifier) }]
      }
    })
    expect(fake.activities).toEqual([
      expect.objectContaining({
        agentSessionId: 'session-1',
        content: { type: 'thought', body: 'Reviewer on Test Mac is picking this up.' }
      })
    ])

    const reply = {
      v: 1,
      replyId: 'reply-1',
      conversation: start!.conversation,
      turnId: Date.now(),
      text: 'Found it: Safari drops the cookie.'
    }
    const posted = await host.call('POST', '/v1/connector/replies', reply)
    expect(ConnectorReplyResponseSchema.parse(posted.json)).toMatchObject({ status: 'posted' })
    const retried = await host.call('POST', '/v1/connector/replies', reply)
    expect(retried.json).toEqual(posted.json)
    expect(fake.activities.filter((activity) => activity.content.type === 'response')).toEqual([
      expect.objectContaining({
        content: { type: 'response', body: 'Found it: Safari drops the cookie.' }
      })
    ])

    // A follow-up in the session is the conversation's next message; Stop cancels its turn.
    await fake.sendWebhook(
      sessionEvent(issue, owner, '', {
        action: 'prompted',
        agentActivity: { body: 'And on Firefox?', userId: owner.id }
      })
    )
    await fake.sendWebhook(
      sessionEvent(issue, owner, '', {
        action: 'prompted',
        agentActivity: { body: 'stop', userId: owner.id, signal: 'stop' }
      })
    )
    const next = await deliveries(host)
    expect(next.map((delivery) => delivery.kind)).toEqual(['send', 'cancel'])
    expect(next[0]).toMatchObject({ text: 'And on Firefox?', conversation: start!.conversation })
  })

  it('goes to the asker’s default bot when they name none, and asks which bot when that’s unclear', async () => {
    const { host, owner } = await installedWorkspace(fake)
    await host.hello({
      bots: [linearBot(fake), linearBot(fake, { id: 'bot-2', name: 'Triage', handle: 'triage' })]
    })
    const issue = fake.issue()
    await fake.sendWebhook(sessionEvent(issue, owner, '@topo hi'))
    expect(await deliveries(host)).toEqual([])
    expect(fake.activities.at(-1)?.content.body).toBe(
      'Which bot? Mention one by name: @Topo reviewer, @Topo triage.'
    )
    await host.call('PUT', `/v1/connector/linear/workspaces/${fake.org.id}/default-bot`, {
      v: 1,
      botId: 'bot-2'
    })
    await fake.sendWebhook(
      sessionEvent(issue, owner, '', {
        agentSession: { ...sessionEvent(issue, owner, '').agentSession, id: 'session-2' }
      })
    )
    const [start] = await deliveries(host)
    expect(start).toMatchObject({ kind: 'start', bareMention: true })
    expect((start as { placeId: string }).placeId).toBe(
      Buffer.from(JSON.stringify(['bot', 'bot-2'])).toString('base64url')
    )
  })

  it('takes a member the owner added, and asks the owner for someone it doesn’t take', async () => {
    const { host } = await installedWorkspace(fake)
    const member = fake.person({ name: 'Mo Member' })
    const stranger = fake.person({ name: 'Sam Stranger', email: 'sam@globex.test' })
    await host.hello({ bots: [linearBot(fake, {}, [member.id])] })
    const issue = fake.issue()
    await fake.sendWebhook(sessionEvent(issue, member, '@topo reviewer go'))
    const [start] = await deliveries(host)
    expect(start).toMatchObject({ kind: 'start', asker: { role: 'member', userId: member.id } })

    const asked = sessionEvent(issue, stranger, '@topo reviewer go')
    await fake.sendWebhook({ ...asked, agentSession: { ...asked.agentSession, id: 'session-9' } })
    expect(await deliveries(host)).toEqual([])
    expect(fake.activities.at(-1)?.content.body).toBe(
      'Reviewer only takes requests from people Olive Owner added. I asked Olive Owner to give you access.'
    )
    const listed = ConnectorAccessRequestListSchema.parse(
      (await host.call('GET', '/v1/connector/access-requests')).json
    )
    expect(listed.requests).toEqual([
      expect.objectContaining({
        botId: 'bot-1',
        source: 'linear',
        workspaceId: fake.org.id,
        workspaceName: 'Globex',
        requester: {
          id: stranger.id,
          name: 'Sam Stranger',
          handle: 'Sam Stranger',
          detail: 'sam@globex.test'
        }
      })
    ])
    const requestId = listed.requests[0]!.requestId
    const decided = await host.call('POST', `/v1/connector/access-requests/${requestId}/decision`, {
      v: 1,
      decision: 'granted'
    })
    expect(decided.status).toBe(204)
    const after = ConnectorAccessRequestListSchema.parse(
      (await host.call('GET', '/v1/connector/access-requests')).json
    )
    expect(after.requests).toEqual([])
    // Granted, but the bot doesn't list them yet: the owner's Topo can still finish adding them.
    expect(after.granted?.map((request) => request.requestId)).toEqual([requestId])
  })

  it('starts a bot from its bot:<handle> label and answers on the issue as the bot', async () => {
    const { host, owner } = await installedWorkspace(fake)
    await host.hello({ bots: [linearBot(fake)] })
    const issue = fake.issue()
    await fake.sendWebhook({
      type: 'Issue',
      action: 'update',
      actor: { id: owner.id, type: 'user', name: owner.name },
      data: fake.issueData(issue, {
        labelIds: ['label-bot'],
        labels: [{ id: 'label-bot', name: 'bot:reviewer' }]
      }),
      updatedFrom: { labelIds: [] }
    })
    const [start] = await deliveries(host)
    expect(start).toMatchObject({
      kind: 'start',
      conversation: { source: 'linear', externalId: `linear-issue:${issue.id}` },
      asker: { role: 'owner', text: `Added the bot:reviewer label to ${issue.identifier}.` }
    })
    await host.call('POST', '/v1/connector/replies', {
      v: 1,
      replyId: 'reply-label',
      conversation: start!.conversation,
      turnId: Date.now(),
      text: 'Looking into it.'
    })
    expect(fake.comments).toEqual([
      expect.objectContaining({
        issueId: issue.id,
        body: 'Looking into it.',
        createAsUser: 'Reviewer'
      })
    ])
  })

  it('tells the asker when the bot’s host never took the request', async () => {
    const { host, owner } = await installedWorkspace(fake)
    await host.hello({ bots: [linearBot(fake)] })
    await fake.sendWebhook(sessionEvent(fake.issue(), owner, '@topo reviewer hi'))
    const [start] = await deliveries(host)
    await host.ack([
      {
        deliveryId: start!.deliveryId,
        step: 'done',
        result: { outcome: 'refused', reason: 'bot_paused' }
      }
    ])
    expect(fake.activities.at(-1)?.content).toEqual({
      type: 'error',
      body: 'Reviewer couldn’t take this (bot_paused).'
    })
  })
})

describe('Linear automation triggers', () => {
  async function ruleHost(rules: Record<string, unknown>[], members: string[] = []) {
    const setup = await installedWorkspace(fake)
    await setup.host.hello({
      features: ['answer', 'cancel', 'trigger', 'webhook'],
      bots: [linearBot(fake, {}, members)],
      triggers: rules.map((rule) => linearRule(rule))
    })
    return setup
  }

  it('starts issue_moved for a matching team, never on the owner’s own move', async () => {
    const { host, owner } = await ruleHost([{ in: ['ENG'], textContains: 'done' }])
    const colleague = fake.person({ name: 'Cole' })
    const issue = fake.issue()
    const moved = (actor: FakeLinearUser, state: string) => ({
      type: 'Issue',
      action: 'update',
      actor: { id: actor.id, type: 'user', name: actor.name },
      data: fake.issueData(issue, {
        stateId: 'state-done',
        state: { id: 'state-done', name: state, type: 'completed' }
      }),
      updatedFrom: { stateId: 'state-started' }
    })
    await fake.sendWebhook(moved(owner, 'Done'))
    await fake.sendWebhook(moved(colleague, 'In Review'))
    expect(await deliveries(host)).toEqual([])
    await fake.sendWebhook(moved(colleague, 'Done'), { deliveryId: 'move-1' })
    const [trigger] = await deliveries(host)
    expect(trigger).toMatchObject({
      kind: 'trigger',
      automationId: 'auto-linear',
      triggerId: 'linear-rule-1',
      botId: 'bot-1',
      conversation: { source: 'linear', externalId: `linear-issue:${issue.id}` },
      event: {
        key: 'move-1',
        actorId: colleague.id,
        actor: 'Cole',
        subject: issue.identifier,
        place: 'ENG Engineering',
        url: issue.url,
        text: `Moved to Done: ${issue.title}`
      }
    })
  })

  it('starts assigned only for the owner it names, and mentioned for a comment naming them', async () => {
    const { host, owner } = await ruleHost([
      { id: 'rule-assigned', event: 'assigned', inThread: true },
      { id: 'rule-mentioned', event: 'mentioned' }
    ])
    const colleague = fake.person()
    const issue = fake.issue()
    const assign = (assigneeId: string) => ({
      type: 'Issue',
      action: 'update',
      actor: { id: colleague.id, type: 'user' },
      data: fake.issueData(issue, { assigneeId }),
      updatedFrom: { assigneeId: null }
    })
    await fake.sendWebhook(assign(colleague.id))
    await fake.sendWebhook(assign(owner.id))
    const comment = (body: string) => ({
      type: 'Comment',
      action: 'create',
      actor: { id: colleague.id, type: 'user' },
      data: {
        id: crypto.randomUUID(),
        body,
        userId: colleague.id,
        issueId: issue.id,
        issue: { ...fake.issueData(issue) }
      }
    })
    await fake.sendWebhook(comment('@someone else, have a look'))
    await fake.sendWebhook(comment('@olive can you check?'))
    const queued = await deliveries(host)
    expect(queued.map((delivery) => (delivery as { triggerId: string }).triggerId)).toEqual([
      'rule-assigned',
      'rule-mentioned'
    ])
    expect(queued[0]).toMatchObject({ inThread: true })
    // An inThread run answers on the issue.
    const posted = await host.call('POST', '/v1/connector/replies', {
      v: 1,
      replyId: 'run-reply',
      conversation: queued[0]!.conversation,
      turnId: Date.now(),
      text: 'Reproduced.'
    })
    expect(posted.json.status).toBe('posted')
    expect(fake.comments.at(-1)).toMatchObject({ issueId: issue.id, body: 'Reproduced.' })
  })

  it('matches project= by asking Linear for a comment’s issue project, and from= by person', async () => {
    const colleague = fake.person()
    const other = fake.person()
    const { host } = await ruleHost([
      {
        event: 'issue_created',
        project: [`linear:${fake.org.id}:project:project-checkout`],
        from: [colleague.id]
      }
    ])
    const inProject = fake.issue({ projectId: 'project-checkout' })
    const created = (issue: FakeLinearIssue, actor: FakeLinearUser) => ({
      type: 'Issue',
      action: 'create',
      actor: { id: actor.id, type: 'user' },
      data: fake.issueData(issue)
    })
    await fake.sendWebhook(created(fake.issue(), colleague))
    await fake.sendWebhook(created(inProject, other))
    await fake.sendWebhook(created(inProject, colleague))
    const queued = await deliveries(host)
    expect(queued).toHaveLength(1)
    expect(queued[0]).toMatchObject({
      event: { subject: inProject.identifier, actorId: colleague.id }
    })
  })

  it('ignores an integration’s change and a paused bot’s rules', async () => {
    const { host } = await ruleHost([{ event: 'issue_created' }])
    const issue = fake.issue()
    await fake.sendWebhook({
      type: 'Issue',
      action: 'create',
      actor: { id: 'integration-1', type: 'integration' },
      data: fake.issueData(issue)
    })
    expect(await deliveries(host)).toEqual([])
    await host.hello({
      features: ['answer', 'cancel', 'trigger', 'webhook'],
      bots: [linearBot(fake, { paused: true })],
      triggers: [linearRule({ event: 'issue_created' })]
    })
    await fake.sendWebhook({
      type: 'Issue',
      action: 'create',
      actor: { id: fake.person().id, type: 'user' },
      data: fake.issueData(issue)
    })
    expect(await deliveries(host)).toEqual([])
  })
})

describe('a bot acting in Linear', () => {
  it('comments on an issue by its key, once per postId, under the bot’s name', async () => {
    const { host } = await installedWorkspace(fake)
    await host.hello({ bots: [linearBot(fake)] })
    const issue = fake.issue()
    const body = {
      v: 1,
      postId: 'post-1',
      issue: issue.identifier,
      text: 'Nightly run: all green.'
    }
    expect((await host.call('POST', '/v1/connector/bots/bot-1/linear/comments', body)).status).toBe(
      204
    )
    expect((await host.call('POST', '/v1/connector/bots/bot-1/linear/comments', body)).status).toBe(
      204
    )
    expect(fake.comments).toEqual([
      expect.objectContaining({
        issueId: issue.id,
        body: 'Nightly run: all green.',
        createAsUser: 'Reviewer'
      })
    ])
    const missing = await host.call('POST', '/v1/connector/bots/bot-1/linear/comments', {
      ...body,
      postId: 'post-2',
      issue: 'NOPE-1'
    })
    expect(missing).toMatchObject({ status: 404, json: { error: 'issue_not_found' } })
  })

  it('reads an issue, posts on it, finds issues and lists its places through the actions route', async () => {
    const { host } = await installedWorkspace(fake)
    await host.hello({ bots: [linearBot(fake)] })
    const issue = fake.issue({ title: 'Checkout fails' })
    const act = async (body: Record<string, unknown>) =>
      ConnectorActionResponseSchema.parse(
        (await host.call('POST', '/v1/connector/actions', { v: 1, botId: 'bot-1', ...body })).json
      )

    const capabilities = await act({ verb: 'capabilities' })
    expect(capabilities.ok && capabilities.result.sources?.[0]).toMatchObject({
      source: 'linear',
      verbs: { read: { status: 'yes' }, post: { status: 'yes' } }
    })
    const places = await act({ verb: 'places' })
    expect(places.ok && places.result.workspaces?.[0]?.places?.[0]).toMatchObject({
      ref: `linear:${fake.org.id}:team:team-eng`,
      key: 'ENG'
    })
    const posted = await act({
      verb: 'post',
      ref: issue.url,
      args: { text: 'On it.', postId: 'p-1' }
    })
    expect(posted.ok && posted.result.target?.ref).toBe(`linear:${fake.org.id}:${issue.id}`)
    const read = await act({ verb: 'read', ref: issue.identifier })
    expect(read.ok && read.result.facts).toMatchObject({
      state: { name: 'In Progress', type: 'started' },
      labels: ['bug']
    })
    expect(read.ok && read.result.messages?.map((message) => message.text)).toEqual([
      'Checkout fails on Safari',
      'On it.'
    ])
    const found = await act({ verb: 'find', args: { text: 'checkout' } })
    expect(found.ok && found.result.matches?.map((match) => match.key)).toEqual([issue.identifier])
    // The desktop resolves a rule's names (in: ENG, project: Checkout) with find on the bare name.
    const team = await act({ verb: 'find', ref: 'ENG', args: { of: 'place' } })
    expect(team.ok && team.result.matches).toEqual([
      expect.objectContaining({
        ref: `linear:${fake.org.id}:team:team-eng`,
        key: 'ENG',
        exact: true
      })
    ])
    const project = await act({ verb: 'find', ref: 'Checkout', args: { of: 'project' } })
    const projectRef = `linear:${fake.org.id}:project:project-checkout`
    expect(project.ok && project.result.matches?.[0]).toMatchObject({
      ref: projectRef,
      exact: true
    })
    // ...and names a ref with its own find.
    const labelled = await act({ verb: 'find', ref: projectRef, args: {} })
    expect(labelled.ok && labelled.result.matches).toEqual([
      { ref: projectRef, label: 'Checkout', exact: true }
    ])
    const unknown = await act({ verb: 'read', ref: 'ENG-999' })
    expect(unknown).toMatchObject({ ok: false, refusal: 'not_found' })
  })

  it('refuses a reply to a conversation the account never had', async () => {
    const host = await ConnectorHost.signIn()
    await connectLinear(host, fake, fake.person({ admin: true }))
    const answer = await host.call('POST', '/v1/connector/replies', {
      v: 1,
      replyId: 'r',
      conversation: { source: 'linear', externalId: 'linear-session:nope' },
      turnId: 1,
      text: 'hi'
    })
    expect(answer).toMatchObject({ status: 404, json: { error: 'not_this_hosts_thread' } })
  })
})
