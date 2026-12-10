import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLOUD_ORIGIN, cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'
import { ConnectorHost, setConnectorTestEnv } from './connector-host'
import {
  FakeGitHub,
  fakeGitHubForSignIn,
  githubBot,
  gitHubRedirectsBack,
  GITHUB_WEB,
  INSTALLATION_ID,
  REPO,
  clearGitHubAppEnv,
  type SignInGitHub,
  useGitHubAppEnv
} from './github-test-app'

freshCloudDatabasePerTest()

const NONCE = randomBytes(32).toString('base64url')

/** The browser's trip: the authorize URL GitHub would show, then GitHub's redirect to the callback. */
async function signInThroughGitHub(
  host: ConnectorHost,
  { challenges }: SignInGitHub,
  start: Record<string, unknown> = { loopbackPort: 53999, loopbackNonce: NONCE }
) {
  const started = await host.call('POST', '/v1/connector/github/connect', { v: 1, ...start })
  expect(started.status).toBe(200)
  const authorize = new URL(String(started.json.authorizeUrl))
  expect(`${authorize.origin}${authorize.pathname}`).toBe(`${GITHUB_WEB}/login/oauth/authorize`)
  expect(authorize.searchParams.get('client_id')).toBe('Iv1.testclient')
  expect(authorize.searchParams.get('redirect_uri')).toBe(`${CLOUD_ORIGIN}/v1/github/callback`)
  expect(authorize.searchParams.get('code_challenge_method')).toBe('S256')
  const state = authorize.searchParams.get('state')!
  const callback = await gitHubRedirectsBack(authorize, challenges)
  expect(callback.status).toBe(303)
  return { state, location: new URL(callback.headers.get('location')!), authorize }
}

describe('GitHub sign-in and the account routes', () => {
  beforeEach(() => {
    setConnectorTestEnv()
    useGitHubAppEnv()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('answers every GitHub route with a bare 404 while the app is not configured', async () => {
    clearGitHubAppEnv()
    const host = await ConnectorHost.signIn()
    const state = await host.call('GET', '/v1/connector/github/state')
    expect(state).toMatchObject({ status: 404, json: {} })
    const hello = await host.hello()
    expect(hello.json.features).not.toContain('triggers.github2')
  })

  it('links the GitHub user a loopback trip proved, and lists their installations', async () => {
    const github = fakeGitHubForSignIn()
    const host = await ConnectorHost.signIn()
    const hello = await host.hello({ bots: [githubBot('bot-1', 'ranger')] })
    expect(hello.json.features).toEqual(
      expect.arrayContaining([
        'triggers.github2',
        'triggers.workflows',
        'triggers.own',
        'refs',
        'actions'
      ])
    )
    const before = await host.call('GET', '/v1/connector/github/state')
    expect(before.json).toMatchObject({
      account: null,
      accounts: [],
      installations: [],
      defaultBotId: null
    })
    expect(before.json.installUrl).toBe(`${GITHUB_WEB}/apps/topo-bots/installations/new`)

    const { location } = await signInThroughGitHub(host, github)
    expect(`${location.origin}${location.pathname}`).toBe('http://127.0.0.1:53999/connector/done')
    expect(location.searchParams.get('n')).toBe(NONCE)
    const result = location.searchParams.get('r')!
    expect(result).toMatch(/^[A-Za-z0-9_-]{43}$/)

    const other = await ConnectorHost.signIn()
    expect(
      await other.call('POST', '/v1/connector/github/connect/redeem', { v: 1, result })
    ).toMatchObject({
      status: 409,
      json: { error: 'wrong_account' }
    })
    const redeemed = await host.call('POST', '/v1/connector/github/connect/redeem', {
      v: 1,
      result
    })
    expect(redeemed).toMatchObject({
      status: 200,
      json: {
        identity: { userId: '7001', name: 'Dana Díaz', handle: 'dana' },
        install: 'installed'
      }
    })
    expect(
      await host.call('POST', '/v1/connector/github/connect/redeem', { v: 1, result })
    ).toMatchObject({
      status: 409,
      json: { error: 'expired' }
    })

    const state = await host.call('GET', '/v1/connector/github/state')
    expect(state.json).toEqual({
      installUrl: `${GITHUB_WEB}/apps/topo-bots/installations/new`,
      account: { userId: '7001', login: 'dana' },
      accounts: [
        { userId: '7001', login: 'dana', installations: [INSTALLATION_ID], defaultBotId: null }
      ],
      installations: [
        {
          installationId: INSTALLATION_ID,
          accountLogin: 'avena-health',
          repositories: [{ fullName: REPO.full_name }]
        }
      ],
      defaultBotId: null
    })

    // The default bot is one of the account's own bots.
    expect(
      await host.call('PUT', '/v1/connector/github/default-bot', { v: 1, botId: 'someone-elses' })
    ).toMatchObject({ status: 404, json: { error: 'unknown_bot' } })
    expect(
      (await host.call('PUT', '/v1/connector/github/default-bot', { v: 1, botId: 'bot-1' })).status
    ).toBe(204)
    expect((await host.call('GET', '/v1/connector/github/state')).json.defaultBotId).toBe('bot-1')

    const links = await host.call('GET', '/v1/connector/links')
    expect(links.json).toEqual({
      links: [
        {
          source: 'github',
          workspaceId: 'github.com',
          workspaceName: '',
          userId: '7001',
          name: 'dana',
          linkedAt: expect.any(Number)
        }
      ]
    })
    expect((await host.call('DELETE', '/v1/connector/links/github/github.com/9999')).json).toEqual({
      error: 'not_linked'
    })
    expect((await host.call('DELETE', '/v1/connector/github/link?userId=7001')).status).toBe(204)
    expect((await host.call('GET', '/v1/connector/github/state')).json.account).toBeNull()
  })

  it('goes on to the install page to add access, and hands back an owner approval as requested', async () => {
    const github = fakeGitHubForSignIn({ installations: [] })
    const host = await ConnectorHost.signIn()
    const { location, state } = await signInThroughGitHub(host, github, {
      addAccess: { workspace: 'avena-health' },
      switchAccount: true
    })
    expect(`${location.origin}${location.pathname}`).toBe(
      `${GITHUB_WEB}/apps/topo-bots/installations/new`
    )
    expect(location.searchParams.get('state')).toBe(state)

    // An org member without rights asks an owner to approve; GitHub comes back with setup_action=request.
    const back = await cloudFetch(
      `${CLOUD_ORIGIN}/v1/github/callback?setup_action=request&state=${encodeURIComponent(state)}`
    )
    const page = new URL(back.headers.get('location')!)
    expect(page.pathname).toBe('/github/connected')
    const result = page.searchParams.get('t')!
    const redeemed = await host.call('POST', '/v1/connector/github/connect/redeem', {
      v: 1,
      result
    })
    expect(redeemed.json).toMatchObject({ identity: { handle: 'dana' }, install: 'requested' })
  })

  it('voids a trip once the account starts another', async () => {
    const github = fakeGitHubForSignIn()
    const host = await ConnectorHost.signIn()
    const started = await host.call('POST', '/v1/connector/github/connect', { v: 1 })
    const firstState = new URL(String(started.json.authorizeUrl)).searchParams.get('state')!
    await signInThroughGitHub(host, github, {})
    const stale = await cloudFetch(
      `${CLOUD_ORIGIN}/v1/github/callback?code=x&state=${encodeURIComponent(firstState)}`
    )
    expect(new URL(stale.headers.get('location')!).searchParams.get('error')).toBe('expired')
  })

  it('finds a GitHub user by exact login for Who can ask', async () => {
    new FakeGitHub()
      .on('GET /users/:login', (call) =>
        call.path === '/users/octocat' ? { json: { id: 583231, login: 'octocat' } } : undefined
      )
      .install()
    const host = await ConnectorHost.signIn()
    expect((await host.call('GET', '/v1/connector/github/users?q=octocat')).json).toEqual({
      members: [{ id: '583231', name: 'octocat' }],
      complete: true
    })
    expect((await host.call('GET', '/v1/connector/github/users?q=nobody-here')).json).toEqual({
      members: [],
      complete: true
    })
    expect((await host.call('GET', '/v1/connector/github/users?q=not%20a%20login')).json).toEqual({
      members: [],
      complete: true
    })
  })
})
