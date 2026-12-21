import { ConnectorPollResponseSchema, type ConnectorDelivery } from '@topo-cloud/connector-contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDatabase } from '../src/database/topo-cloud-database'
import { saveGitHubLink } from '../src/github/github-links'
import { freshCloudDatabasePerTest } from './cloud-test-server'
import { ConnectorHost, setConnectorTestEnv } from './connector-host'
import {
  FakeGitHub,
  githubBot,
  githubRule,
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
const SHA = 'a'.repeat(40)

type Delivery = Extract<ConnectorDelivery, { kind: 'trigger' }>

async function hostWith(rules: unknown[], options: { features?: string[]; bots?: unknown[] } = {}) {
  const host = await ConnectorHost.signIn()
  await saveGitHubLink({
    userId: host.userId,
    githubUserId: String(OWNER.id),
    login: OWNER.login,
    name: 'Dana',
    installations: [INSTALLATION_ID],
    tokensSealed: null
  })
  const hello = await host.hello({
    features: options.features ?? ['answer', 'cancel', 'trigger', 'askerNote'],
    bots: options.bots ?? [githubBot('bot-1', 'ranger', [String(TEAMMATE.id)])],
    triggers: rules
  })
  expect(hello.status).toBe(200)
  return host
}

async function deliveries(host: ConnectorHost): Promise<Delivery[]> {
  const polled = await host.poll()
  expect(polled.status).toBe(200)
  expect(ConnectorPollResponseSchema.safeParse(polled.json).success).toBe(true)
  const list = polled.json.deliveries as Delivery[]
  if (list.length > 0) {
    await host.ack(list.map((entry) => ({ deliveryId: entry.deliveryId, step: 'received' })))
  }
  return list
}

const issue = (number: number, extra: Record<string, unknown> = {}) => ({
  number,
  title: 'Checkout is down',
  body: 'It 500s since the deploy',
  html_url: `https://github.com/${REPO.full_name}/issues/${number}`,
  user: STRANGER,
  ...extra
})

const pull = (number: number, extra: Record<string, unknown> = {}) => ({
  number,
  title: 'Fix checkout',
  body: 'Restores the session cookie',
  html_url: `https://github.com/${REPO.full_name}/pull/${number}`,
  user: OWNER,
  merged: false,
  head: { ref: 'fix-checkout', sha: SHA, repo: { id: REPO.id } },
  base: { ref: 'main', sha: 'b'.repeat(40), repo: { id: REPO.id } },
  ...extra
})

describe('GitHub webhooks', () => {
  beforeEach(() => {
    setConnectorTestEnv()
    useGitHubAppEnv()
    new FakeGitHub().install()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps no record of an event that carries nothing for Topo', async () => {
    const payload = { action: 'created', check_run: { name: 'test' }, sender: STRANGER }
    const first = await sendGitHubWebhook('check_run', payload, { deliveryId: 'delivery-idle' })
    expect(first.json).toEqual({ status: 'processed', queued: 0 })
    const db = await getDatabase()
    expect((await db.execute('SELECT * FROM github_webhook_deliveries')).rows).toHaveLength(0)
  })

  it('checks the signature and takes each delivery id once', async () => {
    const host = await hostWith([githubRule('r1', 'issue_opened')])
    const payload = { action: 'opened', issue: issue(4), sender: STRANGER }
    const forged = await sendGitHubWebhook('issues', payload, { secret: 'not-the-secret' })
    expect(forged).toMatchObject({ status: 401, json: { error: 'invalid_signature' } })
    expect(await sendGitHubWebhook('ping', { zen: 'Keep it logically awesome.' })).toMatchObject({
      status: 200,
      json: { status: 'pong' }
    })
    const first = await sendGitHubWebhook('issues', payload, { deliveryId: 'delivery-1' })
    expect(first.json).toEqual({ status: 'processed', queued: 1 })
    const again = await sendGitHubWebhook('issues', payload, { deliveryId: 'delivery-1' })
    expect(again.json).toEqual({ status: 'duplicate' })
    const [delivery] = await deliveries(host)
    expect(delivery).toMatchObject({
      kind: 'trigger',
      automationId: 'auto-r1',
      triggerId: 'r1',
      botId: 'bot-1',
      conversation: { source: 'github' },
      event: {
        key: 'delivery-1:issue_opened',
        actorId: '7003',
        actor: 'lee',
        subject: 'avena-health/api#4',
        place: 'avena-health/api#4',
        url: 'https://github.com/avena-health/api/issues/4',
        text: 'Checkout is down\n\nIt 500s since the deploy'
      }
    })
    expect(delivery!.inThread).toBeUndefined()
  })

  it('maps issues: closed, labeled (by label) and assigned (to the owner only)', async () => {
    const host = await hostWith([
      githubRule('closed', 'issue_closed'),
      githubRule('bug', 'labeled', { label: 'BUG' }),
      githubRule('mine', 'assigned')
    ])
    await sendGitHubWebhook('issues', { action: 'closed', issue: issue(5), sender: STRANGER })
    await sendGitHubWebhook('issues', {
      action: 'labeled',
      issue: issue(5),
      label: { name: 'bug' },
      sender: STRANGER
    })
    await sendGitHubWebhook('issues', {
      action: 'labeled',
      issue: issue(5),
      label: { name: 'docs' },
      sender: STRANGER
    })
    await sendGitHubWebhook('issues', {
      action: 'assigned',
      issue: issue(5),
      assignee: TEAMMATE,
      sender: STRANGER
    })
    await sendGitHubWebhook('issues', {
      action: 'assigned',
      issue: issue(5),
      assignee: OWNER,
      sender: STRANGER
    })
    const got = await deliveries(host)
    expect(got.map((entry) => entry.triggerId)).toEqual(['closed', 'bug', 'mine'])
    expect(got[1]!.event.text).toBe('bug')
  })

  it('maps comments, mentions of the owner and in-thread rules; skips the owner, the app and other apps', async () => {
    const host = await hostWith([
      githubRule('comment', 'comment', { inThread: true }),
      githubRule('mention', 'mentioned')
    ])
    const comment = (user: object, body: string, extra: Record<string, unknown> = {}) => ({
      action: 'created',
      issue: issue(7),
      comment: { id: 99, body, html_url: 'https://github.com/c/99', user, ...extra },
      sender: user
    })
    await sendGitHubWebhook('issue_comment', comment(STRANGER, 'Still broken, @dana can you look?'))
    await sendGitHubWebhook('issue_comment', comment(OWNER, 'On it'))
    await sendGitHubWebhook(
      'issue_comment',
      comment({ id: 1, login: 'topo-bots[bot]', type: 'Bot' }, 'Done')
    )
    await sendGitHubWebhook(
      'issue_comment',
      comment(STRANGER, 'From an assistant', { performed_via_github_app: { slug: 'some-ai' } })
    )
    const got = await deliveries(host)
    expect(got.map((entry) => entry.triggerId)).toEqual(['comment', 'mention'])
    const [threaded, mention] = got
    expect(threaded).toMatchObject({ inThread: true, conversation: { source: 'github' } })
    expect(threaded!.conversation.externalId).toMatch(/^ght-/)
    expect(mention!.conversation.externalId).toMatch(/^ghe-/)
    expect(mention!.event.text).toBe('Still broken, @dana can you look?')
  })

  it("maps pull requests: the owner's own only with from=me, and its endings whoever does them", async () => {
    const host = await hostWith([
      githubRule('opened-mine', 'pr_opened', { fromOwner: true }),
      githubRule('opened-any', 'pr_opened', { botId: 'bot-1', automationId: 'auto-any' }),
      githubRule('pushed', 'pr_pushed'),
      githubRule('merged', 'pr_merged'),
      githubRule('closed', 'pr_closed'),
      githubRule('ready', 'pr_ready'),
      githubRule('review-me', 'review_requested')
    ])
    await sendGitHubWebhook('pull_request', {
      action: 'opened',
      pull_request: pull(12),
      sender: OWNER
    })
    await sendGitHubWebhook('pull_request', {
      action: 'synchronize',
      pull_request: pull(12, { user: STRANGER }),
      sender: STRANGER
    })
    await sendGitHubWebhook('pull_request', {
      action: 'closed',
      pull_request: pull(12, { merged: true }),
      sender: OWNER
    })
    await sendGitHubWebhook('pull_request', {
      action: 'closed',
      pull_request: pull(13),
      sender: STRANGER
    })
    await sendGitHubWebhook('pull_request', {
      action: 'ready_for_review',
      pull_request: pull(14, { user: STRANGER }),
      sender: STRANGER
    })
    await sendGitHubWebhook('pull_request', {
      action: 'review_requested',
      pull_request: pull(15, { user: STRANGER }),
      requested_reviewer: OWNER,
      sender: STRANGER
    })
    const got = await deliveries(host)
    expect(got.map((entry) => entry.triggerId)).toEqual([
      'opened-mine',
      'pushed',
      'merged',
      'closed',
      'ready',
      'review-me'
    ])
    expect(got[0]!.event).toMatchObject({
      fromOwner: true,
      actorId: '7001',
      pr: { repoId: '555', number: 12, headRef: 'fix-checkout', headSha: SHA, headRepoId: '555' }
    })
    expect(got[2]!.event.fromOwner).toBe(true)
  })

  it('maps reviews and review comments, with from= and except=', async () => {
    const host = await hostWith([
      githubRule('review', 'review', { from: [String(TEAMMATE.id)] }),
      githubRule('notes', 'review_comment', { exceptFrom: [String(STRANGER.id)] })
    ])
    await sendGitHubWebhook('pull_request_review', {
      action: 'submitted',
      pull_request: pull(12),
      review: {
        id: 5,
        state: 'CHANGES_REQUESTED',
        body: 'Needs a test',
        html_url: 'https://github.com/r/5',
        user: TEAMMATE
      },
      sender: TEAMMATE
    })
    await sendGitHubWebhook('pull_request_review', {
      action: 'submitted',
      pull_request: pull(12),
      review: {
        id: 6,
        state: 'APPROVED',
        body: '',
        html_url: 'https://github.com/r/6',
        user: STRANGER
      },
      sender: STRANGER
    })
    for (const user of [STRANGER, TEAMMATE]) {
      await sendGitHubWebhook('pull_request_review_comment', {
        action: 'created',
        pull_request: pull(12),
        comment: { id: user.id, body: 'nit', html_url: 'https://github.com/rc', user },
        sender: user
      })
    }
    const got = await deliveries(host)
    expect(got.map((entry) => [entry.triggerId, entry.event.actor])).toEqual([
      ['review', 'sam'],
      ['notes', 'sam']
    ])
    expect(got[0]!.event.text).toBe('changes_requested: Needs a test')
  })

  it('maps a failing check, status or run to ci_failed once per commit', async () => {
    const host = await hostWith([
      githubRule('any', 'ci_failed'),
      githubRule('pr', 'ci_failed', { subject: 'avena-health/api#12' })
    ])
    const checkRun = (name: string, conclusion: string, sha = SHA) => ({
      action: 'completed',
      check_run: {
        name,
        conclusion,
        head_sha: sha,
        html_url: `https://github.com/checks/${name}`,
        completed_at: '2026-12-10T10:00:00Z',
        pull_requests: [{ number: 12 }]
      },
      sender: person(41898282, 'github-actions[bot]')
    })
    await sendGitHubWebhook('check_run', checkRun('lint', 'success'))
    await sendGitHubWebhook('check_run', checkRun('test', 'failure'))
    await sendGitHubWebhook('check_run', checkRun('build', 'timed_out'))
    await sendGitHubWebhook('status', {
      sha: 'c'.repeat(40),
      state: 'error',
      context: 'ci/vercel',
      target_url: 'https://vercel.test/x',
      sender: person(1, 'vercel[bot]')
    })
    const got = await deliveries(host)
    expect(got.map((entry) => [entry.triggerId, entry.event.text])).toEqual([
      ['any', `test: failure on ${SHA.slice(0, 7)}`],
      ['pr', `test: failure on ${SHA.slice(0, 7)}`],
      ['any', 'ci/vercel: error on ccccccc']
    ])
    expect(got[1]!.event.subject).toBe('avena-health/api#12')
    expect(got[1]!.event.occurredAt).toBe(Date.parse('2026-12-10T10:00:00Z'))
  })

  it("reads a followed pull request's CI and mergeability for ci_passed, ci_finished and pr_conflicted", async () => {
    const followed = { subject: 'avena-health/api#12' }
    const host = await hostWith([
      githubRule('passed', 'ci_passed', followed),
      githubRule('finished', 'ci_finished', { subject: 'github:9001:555:12' }),
      githubRule('conflicted', 'pr_conflicted', followed)
    ])
    let checks = [
      { name: 'test', status: 'completed', conclusion: 'success' },
      { name: 'lint', status: 'in_progress', conclusion: null }
    ]
    let mergeable: boolean | null = true
    new FakeGitHub()
      .on('GET /repos/avena-health/api/pulls/12', () => ({
        json: { ...pull(12), state: 'open', mergeable }
      }))
      .on('GET /repos/avena-health/api/commits/:sha/check-runs', () => ({
        json: { check_runs: checks }
      }))
      .on('GET /repos/avena-health/api/commits/:sha/status', () => ({
        json: { statuses: [{ context: 'ci/vercel', state: 'success' }] }
      }))
      .install()
    const suite = {
      action: 'completed',
      check_suite: { head_sha: SHA, pull_requests: [{ number: 12 }] },
      sender: person(1, 'github-actions[bot]')
    }
    await sendGitHubWebhook('check_suite', suite)
    expect(await deliveries(host)).toEqual([])

    checks = [checks[0]!, { name: 'lint', status: 'completed', conclusion: 'skipped' }]
    await sendGitHubWebhook('check_suite', suite)
    const passed = await deliveries(host)
    expect(passed.map((entry) => [entry.triggerId, entry.event.text])).toEqual([
      ['passed', 'Fix checkout: every check passed'],
      ['finished', 'result=passed']
    ])
    // Once per commit.
    await sendGitHubWebhook('check_suite', suite)
    expect(await deliveries(host)).toEqual([])

    mergeable = false
    await sendGitHubWebhook('pull_request', {
      action: 'synchronize',
      pull_request: pull(12, { user: STRANGER }),
      sender: STRANGER
    })
    const conflicted = await deliveries(host)
    expect(conflicted.map((entry) => [entry.triggerId, entry.event.text])).toEqual([
      ['conflicted', 'Fix checkout: conflicts with main']
    ])
  })

  it('reports a failed ci_finished with each check that did not pass', async () => {
    const host = await hostWith([
      githubRule('finished', 'ci_finished', { subject: 'avena-health/api#12' })
    ])
    new FakeGitHub()
      .on('GET /repos/avena-health/api/pulls/12', () => ({
        json: { ...pull(12), state: 'open', mergeable: true }
      }))
      .on('GET /repos/avena-health/api/commits/:sha/check-runs', () => ({
        json: { check_runs: [{ name: 'test', status: 'completed', conclusion: 'failure' }] }
      }))
      .on('GET /repos/avena-health/api/commits/:sha/status', () => ({ json: { statuses: [] } }))
      .install()
    await sendGitHubWebhook('check_run', {
      action: 'completed',
      check_run: {
        name: 'test',
        conclusion: 'failure',
        head_sha: SHA,
        pull_requests: [{ number: 12 }]
      },
      sender: person(1, 'github-actions[bot]')
    })
    const [finished] = await deliveries(host)
    expect(finished!.event.text).toBe('result=failed\n- test: failure')
  })

  it('maps finished workflow runs, deployments and security alerts, which nobody asks', async () => {
    const host = await hostWith([
      githubRule('run', 'workflow_finished', { run: '31337', in: ['github:9001:555'] }),
      githubRule('deploy', 'deploy_finished'),
      githubRule('alert', 'security_alert')
    ])
    const run = (id: number) => ({
      action: 'completed',
      workflow_run: {
        id,
        name: 'Release',
        run_number: 88,
        conclusion: 'failure',
        head_sha: SHA,
        head_branch: 'main',
        html_url: `https://github.com/${REPO.full_name}/actions/runs/${id}`,
        pull_requests: []
      },
      sender: OWNER
    })
    await sendGitHubWebhook('workflow_run', run(31337))
    await sendGitHubWebhook('workflow_run', run(1))
    await sendGitHubWebhook('deployment_status', {
      deployment_status: {
        id: 3,
        state: 'success',
        environment: 'production',
        target_url: 'https://app.test'
      },
      deployment: { environment: 'production' },
      sender: OWNER
    })
    await sendGitHubWebhook('deployment_status', {
      deployment_status: { id: 4, state: 'in_progress', environment: 'production' },
      sender: OWNER
    })
    await sendGitHubWebhook('dependabot_alert', {
      action: 'created',
      alert: {
        number: 1,
        html_url: 'https://github.com/a/1',
        security_advisory: { summary: 'lodash prototype pollution', severity: 'high' }
      },
      sender: person(49699333, 'dependabot[bot]')
    })
    await sendGitHubWebhook('code_scanning_alert', {
      action: 'created',
      alert: {
        number: 2,
        html_url: 'https://github.com/a/2',
        rule: { description: 'SQL injection', security_severity_level: 'critical' }
      },
      sender: person(2, 'github-advanced-security[bot]')
    })
    await sendGitHubWebhook('secret_scanning_alert', {
      action: 'created',
      alert: {
        number: 3,
        html_url: 'https://github.com/a/3',
        secret_type_display_name: 'Stripe API Key'
      },
      sender: STRANGER
    })
    const got = await deliveries(host)
    expect(got.map((entry) => [entry.triggerId, entry.event.text])).toEqual([
      ['run', '[conclusion=failure] Release #88 on main'],
      ['deploy', 'production: success'],
      ['alert', 'Dependabot: lodash prototype pollution (high)'],
      ['alert', 'Code scanning: SQL injection (critical)'],
      ['alert', 'Secret scanning: Stripe API Key']
    ])
    expect(got[1]!.event.url).toBe('https://app.test')
  })

  it('starts nothing for a bot off GitHub there, a paused bot, or a host that takes no triggers', async () => {
    const elsewhere = await hostWith([githubRule('r', 'issue_opened')], {
      bots: [
        {
          ...githubBot('bot-1', 'ranger'),
          sharedAppWorkspaces: [{ source: 'github', workspaceId: '1234', members: [] }]
        }
      ]
    })
    const paused = await hostWith([githubRule('r', 'issue_opened')], {
      bots: [githubBot('bot-1', 'ranger', [], { paused: true })]
    })
    const noTriggers = await hostWith([githubRule('r', 'issue_opened')], { features: ['answer'] })
    await sendGitHubWebhook('issues', { action: 'opened', issue: issue(8), sender: STRANGER })
    for (const host of [elsewhere, paused, noTriggers]) {
      expect(await deliveries(host)).toEqual([])
    }
  })

  it('keeps installations from installation webhooks', async () => {
    const account = { id: 1, login: 'avena-health', type: 'Organization' }
    await sendGitHubWebhook('installation', {
      action: 'created',
      installation: { id: 9001, account, repository_selection: 'selected' },
      sender: OWNER
    })
    await sendGitHubWebhook('installation_repositories', {
      action: 'added',
      installation: { id: 9001, account, repository_selection: 'all' },
      sender: OWNER
    })
    const db = await getDatabase()
    const row = (await db.execute('SELECT * FROM github_installations')).rows[0]
    expect(row).toMatchObject({
      installation_id: '9001',
      account_login: 'avena-health',
      repository_selection: 'all',
      deleted_at: null
    })
    await sendGitHubWebhook('installation', {
      action: 'deleted',
      installation: { id: 9001, account },
      sender: OWNER
    })
    expect(
      (await db.execute('SELECT deleted_at FROM github_installations')).rows[0]!.deleted_at
    ).not.toBeNull()
  })

  it("sends pr_event deliveries for a linked author's pull request to a machine that lists prEvents", async () => {
    const host = await hostWith([], { features: ['answer', 'prEvents'] })
    await sendGitHubWebhook('pull_request', {
      action: 'closed',
      pull_request: pull(12, { merged: true }),
      sender: TEAMMATE
    })
    await sendGitHubWebhook('pull_request', {
      action: 'closed',
      pull_request: pull(13, { merged: true, head: { ref: 'x', sha: SHA, repo: { id: 999 } } }),
      sender: TEAMMATE
    })
    const got = await deliveries(host)
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({
      kind: 'pr_event',
      conversation: { source: 'github', externalId: 'ghpr-555-12' },
      event: {
        type: 'merged',
        ref: 'github:9001:555:12',
        repo: { id: '555', fullName: REPO.full_name },
        number: 12,
        headRef: 'fix-checkout',
        headSha: SHA,
        actor: 'sam'
      }
    })
  })
})
