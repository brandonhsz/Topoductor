import { describe, expect, it } from 'vitest'
import { CLOUD_ORIGIN, cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'
import { desktopPkce, exchangeCode, postJson, signUpThroughDesktop, TestBrowser } from './browser-session'

freshCloudDatabasePerTest()

const APPLE_ENDPOINT = 'https://web.push.apple.com/fixture-subscription'
const KEYS = { p256dh: 'fixture-p256dh-value', auth: 'fixture-auth-value' }

async function signedIn(email: string) {
  const browser = new TestBrowser()
  const pkce = desktopPkce()
  const session = (await exchangeCode(await signUpThroughDesktop(browser, pkce, email), pkce)).json
  return { browser, accessToken: String(session.accessToken) }
}

async function web(browser: TestBrowser, path: string, body?: unknown, origin = CLOUD_ORIGIN) {
  const response = await cloudFetch(`${CLOUD_ORIGIN}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(browser.cookie ? { cookie: browser.cookie } : {}),
      ...(body ? { origin, 'content-type': 'application/json' } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  })
  return { status: response.status, json: (await response.json()) as Record<string, unknown> }
}

async function hostList(accessToken: string) {
  const response = await cloudFetch(`${CLOUD_ORIGIN}/v1/push/web-subscriptions`, {
    headers: { authorization: `Bearer ${accessToken}` }
  })
  return { status: response.status, json: (await response.json()) as { subscriptions: { id: string; endpoint: string }[] } }
}

describe('account web push subscriptions', () => {
  it('saves a browser subscription that the account host then lists', async () => {
    const { browser, accessToken } = await signedIn('ana@example.test')
    const saved = await web(browser, '/web/push/subscriptions', { endpoint: APPLE_ENDPOINT, keys: KEYS, label: 'iPhone' })
    expect(saved.status).toBe(200)

    const listed = await hostList(accessToken)
    expect(listed.json.subscriptions).toEqual([{ id: saved.json.id, endpoint: APPLE_ENDPOINT, keys: KEYS }])

    // Saving the same browser again keeps one row.
    await web(browser, '/web/push/subscriptions', { endpoint: APPLE_ENDPOINT, keys: KEYS })
    expect((await hostList(accessToken)).json.subscriptions).toHaveLength(1)
  })

  it('refuses endpoints that are not browser push services and cross-site saves', async () => {
    const { browser } = await signedIn('ana@example.test')
    expect((await web(browser, '/web/push/subscriptions', { endpoint: 'https://evil.example/hook', keys: KEYS })).status).toBe(400)
    expect((await web(browser, '/web/push/subscriptions', { endpoint: 'http://web.push.apple.com/x', keys: KEYS })).status).toBe(400)
    expect(
      (await web(browser, '/web/push/subscriptions', { endpoint: APPLE_ENDPOINT, keys: KEYS }, 'https://evil.example')).status
    ).toBe(403)
  })

  it('moves a browser to the account that saved it last and keeps accounts apart', async () => {
    const ana = await signedIn('ana@example.test')
    const bo = await signedIn('bo@example.test')
    await web(ana.browser, '/web/push/subscriptions', { endpoint: APPLE_ENDPOINT, keys: KEYS })
    await web(bo.browser, '/web/push/subscriptions', { endpoint: APPLE_ENDPOINT, keys: KEYS })
    expect((await hostList(ana.accessToken)).json.subscriptions).toEqual([])
    expect((await hostList(bo.accessToken)).json.subscriptions).toHaveLength(1)
  })

  it('removes a subscription from the browser or when a host reports it dead', async () => {
    const { browser, accessToken } = await signedIn('ana@example.test')
    await web(browser, '/web/push/subscriptions', { endpoint: APPLE_ENDPOINT, keys: KEYS })
    await web(browser, '/web/push/subscriptions/remove', { endpoint: APPLE_ENDPOINT })
    expect((await hostList(accessToken)).json.subscriptions).toEqual([])

    const saved = await web(browser, '/web/push/subscriptions', { endpoint: `${APPLE_ENDPOINT}2`, keys: KEYS })
    expect((await postJson('/v1/push/web-subscriptions/dead', { v: 1, ids: [saved.json.id] }, accessToken)).status).toBe(200)
    expect((await hostList(accessToken)).json.subscriptions).toEqual([])
  })

  it('requires a signed-in host and browser', async () => {
    expect((await hostList('tca_nope')).status).toBe(401)
    expect((await web(new TestBrowser(), '/web/push/subscriptions')).status).toBe(401)
  })
})
