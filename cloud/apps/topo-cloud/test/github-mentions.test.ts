import {
  BARE_MENTION_TEXT,
  CHAT_GONE_REFUSAL,
  ConnectorPollResponseSchema,
  type ConnectorDelivery
} from '@topo-cloud/connector-contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveInstallation } from '../src/github/github-installations'
import { saveGitHubLink, setGitHubDefaultBot } from '../src/github/github-links'
import { freshCloudDatabasePerTest } from './cloud-test-server'
import { ConnectorHost, setConnectorTestEnv } from './connector-host'
import {
  FakeGitHub,
  githubBot,
  INSTALLATION_ID,
  person,
  REPO,
  sendGitHubWebhook,
  useGitHubAppEnv
} from './github-test-app'

freshCloudDatabasePerTest()

const OWNER = person(7001, 'dana')
const TEAMMATE = person(7002, 'sam')
const STRANGER = person(7003, 'lee')

// Starts and sends read through one view: a start's fields are absent on the rest.
type Delivery = ConnectorDelivery &
  Partial<Omit<Extract<ConnectorDelivery, { kind: 'start' }>, 'kind'>>

function fakeGitHub(): FakeGitHub {
  let nextId = 1000
  return new FakeGitHub()
    .on('POST /repos/avena-health/api/issues/:n/comments', () => ({
      status: 201,
      json: { id: nextId++, html_url: 'https://github.com/c' }
    }))
    .on('POST /repos/avena-health/api/pulls/:n/reviews', (call) =>
      call.body.comments?.some((comment) => comment.line > 100)
        ? { status: 422, json: { message: 'Line could not be resolved' } }
        : { json: { id: 77, html_url: 'https://github.com/r/77' } }
    )
    .on('POST /repos/avena-health/api/issues/comments/:id/reactions', () => ({
      status: 201,
      json: {}
    }))
    .on('POST /repos/avena-health/api/issues/:n/reactions', () => ({ status: 201, json: {} }))
    .on('GET /repos/avena-health/api', () => ({ json: REPO }))
    .on('GET /repositories/555', () => ({ json: REPO }))
    .on('GET /repos/avena-health/api/issues/7', () => ({
      json: {
        number: 7,
        title: 'Checkout is down',
        body: 'It 500s',
        html_url: 'https://github.com/avena-health/api/issues/7',
        state: 'open',
        user: { login: 'lee' },
        labels: [{ name: 'bug' }],
        assignee: { login: 'dana' },
        created_at: '2026-12-10T09:00:00Z'
      }
    }))
    .on('GET /repos/avena-health/api/issues/7/comments', () => ({
      json: [
        {
          id: 99,
          body: 'Still broken',
          html_url: 'https://github.com/c/99',
          user: { login: 'sam' },
          created_at: '2026-12-10T10:00:00Z'
        }
      ]
    }))
    .on('GET /installation/repositories', () => ({ json: { repositories: [REPO] } }))
    .install()
}

async function ownerHost(features = ['answer', 'cancel', 'trigger', 'askerNote']) {
  const host = await ConnectorHost.signIn()
  await saveGitHubLink({
    userId: host.userId,
    githubUserId: String(OWNER.id),
    login: OWNER.login,
    name: 'Dana',
    installations: [INSTALLATION_ID],
    tokensSealed: null
  })
  await host.hello({
    features,
    bots: [githubBot('bot-1', 'ranger', [String(TEAMMATE.id)])]
  })
  return host
}

async function deliveries(host: ConnectorHost): Promise<Delivery[]> {
  const polled = await host.poll()
  expect(ConnectorPollResponseSchema.safeParse(polled.json).success).toBe(true)
  return polled.json.deliveries as Delivery[]
}

const commentOn = (number: number, user: object, body: string, id = 99) => ({
  action: 'created',
  issue: {
    number,
    title: 'Checkout is down',
    body: 'It 500s since the deploy',
    html_url: `https://github.com/${REPO.full_name}/issues/${number}`,
    user: STRANGER
  },
  comment: {
    id,
    body,
    html_url: `https://github.com/c/${id}`,
    user,
    created_at: '2026-12-10T10:00:00Z'
  },
  sender: user
})

const comments = (github: FakeGitHub) =>
  github.posted('/repos/avena-health/api/issues/7/comments').map((call) => call.body.body as string)

describe('GitHub mentions', () => {
  let github: FakeGitHub
  beforeEach(() => {
    setConnectorTestEnv()
    useGitHubAppEnv()
    github = fakeGitHub()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("starts the named bot's chat for someone on its Who can ask, then sends to it", async () => {
    const host = await ownerHost()
    const asked = await sendGitHubWebhook(
      'issue_comment',
      commentOn(7, TEAMMATE, '@topo-bots ranger why is this failing?')
    )
    expect(asked.json).toEqual({ status: 'processed', queued: 1 })
    const [start] = await deliveries(host)
    expect(start).toMatchObject({
      kind: 'start',
      agent: 'claude',
      prompt: 'why is this failing?',
      mentioned: true,
      conversation: { source: 'github' },
      asker: {
        userId: '7002',
        name: 'sam',
        role: 'member',
        place: { kind: 'issue', id: 'avena-health/api#7' },
        text: 'why is this failing?',
        context: [{ kind: 'issue', text: 'Checkout is down\n\nIt 500s since the deploy' }],
        messageRef: 'github:9001:555:7:ic99'
      }
    })
    expect(start!.asker!.note).toContain('Asked on GitHub in issue avena-health/api#7.')
    expect(Buffer.from(start!.placeId!, 'base64url').toString()).toBe('["bot","bot-1"]')

    await host.ack([{ deliveryId: start!.deliveryId, step: 'received' }])
    expect(github.posted('/repos/avena-health/api/issues/comments/99/reactions')[0]!.body).toEqual({
      content: 'eyes'
    })
    await host.ack([
      { deliveryId: start!.deliveryId, step: 'done', result: { outcome: 'accepted' } }
    ])

    await sendGitHubWebhook('issue_comment', commentOn(7, OWNER, '@topo-bots ranger', 100))
    const [send] = await deliveries(host)
    expect(send).toMatchObject({
      kind: 'send',
      text: BARE_MENTION_TEXT,
      bareMention: true,
      conversation: start!.conversation,
      asker: { role: 'owner', context: [] }
    })
  })

  it('folds the note into the text for a machine without askerNote', async () => {
    const host = await ownerHost(['answer', 'cancel'])
    await sendGitHubWebhook('issue_comment', commentOn(7, OWNER, '@topo-bots ranger look'))
    const [start] = await deliveries(host)
    expect(start!.asker!.note).toBeUndefined()
    expect(start!.prompt).toMatch(/^look\n\nAsked on GitHub in issue avena-health\/api#7\./)
  })

  it("answers in public: a stranger, no bot named, the asker's default bot, a paused bot", async () => {
    const host = await ownerHost()
    await sendGitHubWebhook('issue_comment', commentOn(7, STRANGER, '@topo-bots ranger hi'))
    await sendGitHubWebhook('issue_comment', commentOn(7, TEAMMATE, '@topo-bots can you look?'))
    expect(await deliveries(host)).toEqual([])
    expect(comments(github)).toEqual([
      expect.stringContaining(
        '@lee, Bot ranger only takes requests from its owner and the people they add.'
      ),
      expect.stringContaining(
        '@sam, which bot? Name one after the mention, as `@topo-bots <bot> …`: `ranger`.'
      )
    ])

    await setGitHubDefaultBot(host.userId, String(OWNER.id), 'bot-1')
    await sendGitHubWebhook('issue_comment', commentOn(7, OWNER, '@topo-bots can you look?'))
    const [start] = await deliveries(host)
    expect(start).toMatchObject({
      kind: 'start',
      prompt: 'can you look?',
      asker: { role: 'owner' }
    })

    await host.hello({
      features: ['answer'],
      bots: [githubBot('bot-1', 'ranger', [], { paused: true })]
    })
    await sendGitHubWebhook('issue_comment', commentOn(8, OWNER, '@topo-bots ranger hi'))
    expect(github.posted('/repos/avena-health/api/issues/8/comments')[0]!.body.body).toContain(
      '@dana, Bot ranger is paused right now.'
    )
  })

  it('starts a new chat when the one a send went to is gone, and says so when an ask is refused', async () => {
    const host = await ownerHost()
    await sendGitHubWebhook('issue_comment', commentOn(7, OWNER, '@topo-bots ranger one'))
    const [start] = await deliveries(host)
    await host.ack([
      { deliveryId: start!.deliveryId, step: 'done', result: { outcome: 'accepted' } }
    ])
    await sendGitHubWebhook('issue_comment', commentOn(7, OWNER, '@topo-bots ranger two', 101))
    const [send] = await deliveries(host)
    expect(send!.kind).toBe('send')
    await host.ack([
      {
        deliveryId: send!.deliveryId,
        step: 'done',
        result: { outcome: 'refused', reason: CHAT_GONE_REFUSAL }
      }
    ])
    const [restart] = await deliveries(host)
    expect(restart).toMatchObject({
      kind: 'start',
      deliveryId: `${send!.deliveryId}:restart`,
      prompt: 'two',
      conversation: start!.conversation
    })
    await host.ack([
      {
        deliveryId: restart!.deliveryId,
        step: 'done',
        result: { outcome: 'refused', reason: 'busy' }
      }
    ])
    expect(comments(github).at(-1)).toContain("Bot ranger couldn't take this request (busy).")
  })

  it('posts replies to its own thread: a comment, a review with notes, notes folded when GitHub refuses them', async () => {
    const host = await ownerHost()
    await host.hello({ features: ['answer'], bots: [githubBot('bot-1', 'ranger')] })
    const pr = {
      action: 'created',
      pull_request: {
        number: 12,
        title: 'Fix checkout',
        body: '',
        html_url: 'https://github.com/avena-health/api/pull/12',
        user: OWNER,
        head: { ref: 'fix', sha: 'a'.repeat(40), repo: { id: REPO.id } },
        base: { ref: 'main', repo: { id: REPO.id } }
      },
      comment: {
        id: 5,
        body: '@topo-bots ranger review this',
        html_url: 'https://github.com/rc/5',
        user: OWNER,
        path: 'a.ts',
        line: 3
      },
      sender: OWNER
    }
    await sendGitHubWebhook('pull_request_review_comment', pr)
    const [start] = await deliveries(host)
    expect(start!.asker!.place).toEqual({ kind: 'pull_request', id: 'avena-health/api#12' })
    const reply = (replyId: string, extra: Record<string, unknown> = {}) =>
      host.call('POST', '/v1/connector/replies', {
        v: 1,
        replyId,
        conversation: start!.conversation,
        turnId: Date.now(),
        text: 'Looks good',
        ...extra
      })
    expect((await reply('r1')).json).toMatchObject({ status: 'posted' })
    expect((await reply('r1')).json).toEqual((await reply('r1')).json)
    expect(github.posted('/repos/avena-health/api/issues/12/comments')).toHaveLength(1)
    expect(github.posted('/repos/avena-health/api/issues/12/comments')[0]!.body.body).toBe(
      'Looks good\n\n<sub>— Bot ranger · Topo</sub>'
    )

    const review = await reply('r2', {
      review: { comments: [{ path: 'a.ts', line: 3, body: 'Nice' }] }
    })
    expect(review.json).toEqual({ status: 'posted', messageId: 'review-77' })
    expect(github.posted('/repos/avena-health/api/pulls/12/reviews')[0]!.body).toMatchObject({
      event: 'COMMENT',
      comments: [{ path: 'a.ts', line: 3, side: 'RIGHT', body: 'Nice' }]
    })

    await reply('r3', { review: { comments: [{ path: 'a.ts', line: 300, body: 'Off the diff' }] } })
    expect(github.posted('/repos/avena-health/api/issues/12/comments').at(-1)!.body.body).toContain(
      '- `a.ts:300`: Off the diff'
    )

    const mentioning = await reply('r4', { text: 'Ask @topo-bots ranger again' })
    expect(mentioning.json.notices).toEqual([expect.stringContaining('ask no bot')])

    const stranger = await ConnectorHost.signIn()
    await stranger.hello({ features: ['answer'], bots: [githubBot('bot-1', 'ranger')] })
    const refused = await stranger.call('POST', '/v1/connector/replies', {
      v: 1,
      replyId: 'x',
      conversation: start!.conversation,
      turnId: Date.now(),
      text: 'Hi'
    })
    expect(refused).toMatchObject({ status: 404, json: { error: 'not_this_hosts_thread' } })
  })

  it('acts on GitHub as the bot: capabilities, places, find, read, post once, react', async () => {
    const host = await ownerHost()
    await saveInstallationRow()
    const act = (verb: string, ref?: string, args: Record<string, unknown> = {}) =>
      host.call('POST', '/v1/connector/actions', {
        v: 1,
        botId: 'bot-1',
        verb,
        ...(ref ? { ref } : {}),
        args
      })

    expect((await act('capabilities')).json).toEqual({
      ok: true,
      result: {
        sources: [
          {
            source: 'github',
            verbs: Object.fromEntries(
              ['reply', 'find', 'read', 'post', 'react'].map((verb) => [
                verb,
                { status: 'yes', actor: 'bot' }
              ])
            )
          }
        ]
      }
    })
    expect((await act('places')).json).toEqual({
      ok: true,
      result: {
        workspaces: [
          {
            source: 'github',
            ref: expect.stringMatching(/^github:9001:/),
            label: 'avena-health',
            places: [{ ref: 'github:9001:555', label: 'avena-health/api', exact: true }]
          }
        ]
      }
    })
    expect((await act('find', 'avena-health/api')).json).toEqual({
      ok: true,
      result: {
        matches: [
          {
            ref: 'github:9001:555',
            label: 'avena-health/api',
            exact: true,
            key: 'avena-health/api'
          }
        ]
      }
    })
    expect((await act('find', 'https://github.com/avena-health/api/issues/7')).json).toMatchObject({
      result: { matches: [{ ref: 'github:9001:555:7', label: 'avena-health/api#7' }] }
    })
    expect((await act('find', 'https://linear.app/avena/issue/ENG-1')).json).toMatchObject({
      ok: false,
      refusal: 'unsupported'
    })

    const read = await act('read', 'github:9001:555:7')
    expect(read.json).toMatchObject({
      ok: true,
      result: {
        target: { ref: 'github:9001:555:7', label: 'avena-health/api#7' },
        messages: [
          { ref: 'github:9001:555:7:is', author: 'lee', text: 'Checkout is down\n\nIt 500s' },
          { ref: 'github:9001:555:7:ic99', author: 'sam', text: 'Still broken' }
        ],
        facts: { state: { name: 'open' }, labels: ['bug'], assignee: 'dana' }
      }
    })

    const post = () => act('post', 'avena-health/api#7', { text: 'On it', postId: 'p-1' })
    const first = await post()
    expect(first.json).toMatchObject({
      ok: true,
      result: { target: { label: 'avena-health/api#7' } }
    })
    expect((await post()).json.result).toMatchObject({
      target: (first.json.result as { target: unknown }).target
    })
    expect(comments(github)).toEqual(['On it\n\n<sub>— Bot ranger · Topo</sub>'])

    expect((await act('react', 'github:9001:555:7:ic99', { emoji: ':tada:' })).json).toMatchObject({
      ok: true
    })
    expect(
      github.posted('/repos/avena-health/api/issues/comments/99/reactions').at(-1)!.body
    ).toEqual({
      content: 'hooray'
    })
    expect((await act('react', 'github:9001:555:7', { emoji: 'sparkles' })).json).toMatchObject({
      ok: false,
      refusal: 'invalid_request'
    })
    expect((await act('edit', 'github:9001:555:7', { text: 'x' })).json).toMatchObject({
      ok: false,
      refusal: 'unsupported'
    })
  })
})

async function saveInstallationRow() {
  await saveInstallation({
    id: Number(INSTALLATION_ID),
    account: { id: 1, login: 'avena-health', type: 'Organization' },
    repository_selection: 'selected'
  })
}
