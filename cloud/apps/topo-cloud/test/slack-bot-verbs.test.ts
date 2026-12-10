import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloudFetch, CLOUD_ORIGIN, freshCloudDatabasePerTest } from './cloud-test-server'
import { ConnectorHost } from './connector-host'
import { type FakeSlack, OWNER, TEAM } from './fake-slack'
import { startFakeSlack, installedBot } from './slack-test-setup'

freshCloudDatabasePerTest()

let slack: FakeSlack

beforeEach(() => {
  slack = startFakeSlack()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the bot’s verbs', () => {
  it('posts, reacts, reads, finds and checks as the bot', async () => {
    const { host } = await installedBot(slack)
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
