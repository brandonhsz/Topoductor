import {
  ConnectorConnectRedeemSchema,
  ConnectorLinearMembersResponseSchema,
  ConnectorLinearStateSchema,
  ConnectorLinksResponseSchema,
  openConnectLogin
} from '@topo-cloud/connector-contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLOUD_ORIGIN, cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'
import { ConnectorHost, setConnectorTestEnv } from './connector-host'
import { FakeLinear, LINEAR_ENV, useLinearEnv } from './fake-linear'
import { connectLinear, linearBot, LOOPBACK_PORT, walkConnectTrip } from './linear-test-setup'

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

describe('Linear switched off', () => {
  it('answers a bare 404 on every Linear route and lists no Linear features', async () => {
    delete process.env.LINEAR_CLIENT_SECRET
    const host = await ConnectorHost.signIn()
    const state = await cloudFetch(`${CLOUD_ORIGIN}/v1/connector/linear/state`, {
      headers: { authorization: `Bearer ${host.token}` }
    })
    expect(state.status).toBe(404)
    expect(await state.text()).toBe('Not Found')
    const webhook = await fake.sendWebhook({ type: 'Issue', action: 'create' })
    expect(webhook.status).toBe(404)
    const hello = await host.hello()
    expect(hello.json.features).not.toContain('triggers.project')
  })

  it('stays off without TOPO_CLOUD_SECRET_KEY, and with TOPO_CLOUD_LINEAR=0', async () => {
    const host = await ConnectorHost.signIn()
    const stateStatus = async () =>
      (
        await cloudFetch(`${CLOUD_ORIGIN}/v1/connector/linear/state`, {
          headers: { authorization: `Bearer ${host.token}` }
        })
      ).status
    expect(await stateStatus()).toBe(200)
    delete process.env.TOPO_CLOUD_SECRET_KEY
    expect(await stateStatus()).toBe(404)
    setConnectorTestEnv()
    process.env.TOPO_CLOUD_LINEAR = '0'
    expect(await stateStatus()).toBe(404)
  })
})

describe('Connect Linear in one trip', () => {
  it('signs a member in with PKCE, links them, and says a workspace admin must install Topo', async () => {
    const host = await ConnectorHost.signIn()
    const person = fake.person({ name: 'Mia Member', displayName: 'mia' })
    const started = await host.call('POST', '/v1/connector/linear/connect', {
      v: 1,
      loopbackPort: LOOPBACK_PORT,
      loopbackNonce: 'n'.repeat(43)
    })
    const authorize = new URL(String(started.json.authorizeUrl))
    expect(authorize.origin + authorize.pathname).toBe('https://linear.app/oauth/authorize')
    expect(Object.fromEntries(authorize.searchParams)).toMatchObject({
      client_id: LINEAR_ENV.LINEAR_CLIENT_ID,
      redirect_uri: `${CLOUD_ORIGIN}/linear/oauth/callback`,
      response_type: 'code',
      scope: 'read',
      actor: 'user',
      code_challenge_method: 'S256'
    })

    const { final } = await walkConnectTrip(fake, authorize.toString(), person)
    const result = final!.searchParams.get('r')!
    // Only a sign-in to identify them: Topo keeps none of it.
    expect(fake.revoked).toHaveLength(1)

    const other = await ConnectorHost.signIn()
    const stolen = await other.call('POST', '/v1/connector/linear/connect/redeem', { v: 1, result })
    expect(stolen).toMatchObject({ status: 409, json: { error: 'wrong_account' } })

    const redeemed = await host.call('POST', '/v1/connector/linear/connect/redeem', {
      v: 1,
      result
    })
    expect(redeemed.status).toBe(200)
    expect(ConnectorConnectRedeemSchema.parse(redeemed.json)).toEqual({
      identity: { userId: person.id, name: 'Mia Member', handle: 'mia', email: person.email },
      workspace: fake.org,
      install: 'needs_admin'
    })
    const again = await host.call('POST', '/v1/connector/linear/connect/redeem', { v: 1, result })
    expect(again).toMatchObject({ status: 409, json: { error: 'expired' } })

    const state = ConnectorLinearStateSchema.parse(
      (await host.call('GET', '/v1/connector/linear/state')).json
    )
    expect(state).toEqual({
      installUrl: `${CLOUD_ORIGIN}/linear/install`,
      workspaces: [
        {
          workspaceId: fake.org.id,
          name: 'Globex',
          urlKey: 'globex',
          installed: false,
          userId: person.id,
          userName: 'Mia Member',
          defaultBotId: null
        }
      ]
    })
  })

  it('has an admin install the app on the way (actor=app), and hands the Mac their sealed login', async () => {
    const host = await ConnectorHost.signIn()
    const admin = fake.person({ admin: true })
    const { redeemed, loginKey } = await connectLinear(host, fake, admin, { loginKey: true })
    const answer = ConnectorConnectRedeemSchema.parse(redeemed.json)
    expect(answer.install).toBe('installed')
    const login = openConnectLogin(loginKey!, answer.sealedLogin!)
    expect(login).toMatchObject({ clientId: LINEAR_ENV.LINEAR_CLIENT_ID })
    expect(login!.accessToken).toMatch(/^lin_oauth_/)
    // The person's login went to the Mac, not to a revoke.
    expect(fake.revoked).toEqual([])
    const state = ConnectorLinearStateSchema.parse(
      (await host.call('GET', '/v1/connector/linear/state')).json
    )
    expect(state.workspaces[0]?.installed).toBe(true)

    // A second account in the same workspace finds Topo installed.
    const second = await ConnectorHost.signIn()
    const member = fake.person()
    const { redeemed: joined } = await connectLinear(second, fake, member)
    expect(joined.json.install).toBe('installed')
  })

  it('answers none when the admin cancels the install', async () => {
    const host = await ConnectorHost.signIn()
    const { redeemed } = await connectLinear(host, fake, fake.person({ admin: true }), {
      installAs: 'deny'
    })
    expect(redeemed.json.install).toBe('none')
  })

  it('refuses a guest as not_a_member, and ends at Open Topo without a loopback', async () => {
    const host = await ConnectorHost.signIn()
    const started = await host.call('POST', '/v1/connector/linear/connect', { v: 1 })
    const { final, page } = await walkConnectTrip(
      fake,
      String(started.json.authorizeUrl),
      fake.person({ guest: true })
    )
    expect(final).toBeNull()
    const html = await page!.text()
    const result = /topo:\/\/linear\/link\?t=([A-Za-z0-9_-]{43})/.exec(html)?.[1]
    expect(result).toBeDefined()
    const redeemed = await host.call('POST', '/v1/connector/linear/connect/redeem', {
      v: 1,
      result
    })
    expect(redeemed).toMatchObject({ status: 409, json: { error: 'not_a_member' } })
  })

  it('voids an earlier trip when the account starts another', async () => {
    const host = await ConnectorHost.signIn()
    const first = await host.call('POST', '/v1/connector/linear/connect', { v: 1 })
    await host.call('POST', '/v1/connector/linear/connect', { v: 1 })
    const { page } = await walkConnectTrip(fake, String(first.json.authorizeUrl), fake.person())
    expect(page?.status).toBe(400)
  })

  it('installs from the state route’s link for an admin of any account', async () => {
    const response = await cloudFetch(`${CLOUD_ORIGIN}/linear/install`)
    const authorize = response.headers.get('location')!
    expect(new URL(authorize).searchParams.get('actor')).toBe('app')
    expect(new URL(authorize).searchParams.get('scope')).toBe(
      'read,write,app:mentionable,app:assignable'
    )
    const page = await cloudFetch(fake.approve(authorize, 'app'))
    expect(await page.text()).toContain('Topo is installed in Globex')
  })
})

describe('a linked account’s Linear routes', () => {
  it('finds members, sets the default bot, lists and unlinks the link', async () => {
    const host = await ConnectorHost.signIn()
    const admin = fake.person({ name: 'Ada Admin', admin: true })
    fake.person({ name: 'Grace Guest', displayName: 'grace', guest: true })
    fake.person({
      name: 'Gil',
      displayName: 'gil',
      avatarUrl: 'https://avatars.linear.app/gil.png'
    })
    await connectLinear(host, fake, admin)
    const workspace = `/v1/connector/linear/workspaces/${fake.org.id}`

    const members = ConnectorLinearMembersResponseSchema.parse(
      (await host.call('GET', `${workspace}/members?q=g`)).json
    )
    expect(members.complete).toBe(true)
    expect(members.members.map((member) => member.name).sort()).toEqual([
      'Gil',
      'Grace Guest (guest)'
    ])
    expect(members.members.find((member) => member.name === 'Gil')).toMatchObject({
      handle: 'gil',
      avatarUrl: 'https://avatars.linear.app/gil.png'
    })

    const unknown = await host.call('PUT', `${workspace}/default-bot`, { v: 1, botId: 'bot-1' })
    expect(unknown).toMatchObject({ status: 404, json: { error: 'unknown_bot' } })
    await host.hello({ bots: [linearBot(fake)] })
    expect(
      (await host.call('PUT', `${workspace}/default-bot`, { v: 1, botId: 'bot-1' })).status
    ).toBe(204)
    const state = ConnectorLinearStateSchema.parse(
      (await host.call('GET', '/v1/connector/linear/state')).json
    )
    expect(state.workspaces[0]?.defaultBotId).toBe('bot-1')

    const links = ConnectorLinksResponseSchema.parse(
      (await host.call('GET', '/v1/connector/links')).json
    )
    expect(links.links).toEqual([
      expect.objectContaining({
        source: 'linear',
        workspaceId: fake.org.id,
        userId: admin.id,
        name: 'Ada Admin'
      })
    ])
    const wrong = await host.call(
      'DELETE',
      `/v1/connector/links/linear/${fake.org.id}/someone-else`
    )
    expect(wrong).toMatchObject({ status: 404, json: { error: 'not_linked' } })
    expect(
      (await host.call('DELETE', `/v1/connector/links/linear/${fake.org.id}/${admin.id}`)).status
    ).toBe(204)
    expect((await host.call('GET', `${workspace}/members?q=g`)).json.error).toBe('not_linked')
    expect((await host.call('DELETE', workspace)).json.error).toBe('not_linked')
  })

  it('refreshes the app token Linear stops taking, and reads a revoked install as not installed', async () => {
    const host = await ConnectorHost.signIn()
    await connectLinear(host, fake, fake.person({ admin: true }))
    const workspace = `/v1/connector/linear/workspaces/${fake.org.id}`
    fake.expireTokens()
    expect((await host.call('GET', `${workspace}/members?q=`)).status).toBe(200)
    await fake.sendWebhook({ type: 'OAuthApp', action: 'revoked', oauthClientId: 'c' })
    expect((await host.call('GET', `${workspace}/members?q=`)).json.error).toBe('not_installed')
    const state = ConnectorLinearStateSchema.parse(
      (await host.call('GET', '/v1/connector/linear/state')).json
    )
    expect(state.workspaces[0]?.installed).toBe(false)
  })
})
