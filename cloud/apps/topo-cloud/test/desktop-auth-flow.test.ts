import { afterEach, describe, expect, it, vi } from 'vitest'
import { loginAttemptKey } from '../src/accounts/login-rate-limit'
import { CLOUD_CAPABILITY_FLAGS } from '../src/auth/cloud-capability-flags'
import { resolveAccessToken } from '../src/auth/access-token-auth'
import { REFRESH_ROTATION_GRACE_MS } from '../src/auth/desktop-sessions'
import { CLOUD_ORIGIN, freshCloudDatabasePerTest } from './cloud-test-server'
import {
  authorizeUrl,
  desktopPkce,
  exchangeCode,
  LOCAL_PROFILE_ID,
  location,
  LOOPBACK_REDIRECT,
  MACHINE_ID,
  postJson,
  signUpThroughDesktop,
  TestBrowser
} from './browser-session'

freshCloudDatabasePerTest()

afterEach(() => {
  vi.useRealTimers()
})

async function signedInDesktop() {
  const pkce = desktopPkce()
  const code = await signUpThroughDesktop(new TestBrowser(), pkce)
  const exchanged = await exchangeCode(code, pkce)
  expect(exchanged.status).toBe(200)
  return exchanged.json as {
    accessToken: string
    refreshToken: string
    expiresAt: number
    cloud: Record<string, unknown>
    organizations: { orgId: string; name: string; role: string }[]
  }
}

describe('desktop sign-in (authorization code + PKCE)', () => {
  it('signs up from the authorize link and returns the code to the loopback with its state', async () => {
    const pkce = desktopPkce()
    const browser = new TestBrowser()
    const toSignIn = location(await browser.get(authorizeUrl(pkce)))
    expect(toSignIn.pathname).toBe('/sign-in')
    const callback = location(
      await browser.postForm('/web/sign-up', {
        email: 'Ana@Example.test',
        password: 'correct horse battery',
        authorize: toSignIn.searchParams.get('authorize') ?? ''
      })
    )
    expect(`${callback.origin}${callback.pathname}`).toBe(LOOPBACK_REDIRECT)
    expect(callback.searchParams.get('state')).toBe(pkce.state)
    expect(callback.searchParams.get('code')).toMatch(/^tcc_/)
    expect(browser.cookie).toMatch(/^topo_cloud_web=/)
  })

  it('exchanges the code for the session object the desktop normalizes', async () => {
    const before = Date.now()
    const session = await signedInDesktop()
    expect(session.accessToken).toMatch(/^tca_/)
    expect(session.refreshToken).toMatch(/^tcr_/)
    expect(session.expiresAt).toBeGreaterThan(before + 59 * 60_000)
    expect(session.cloud).toMatchObject({
      email: 'ana@example.test',
      displayName: 'Ana',
      activeOrgName: 'Personal'
    })
    expect(session.cloud.cloudProfileId).toMatch(/^cp_/)
    expect(session.organizations).toEqual([
      { orgId: session.cloud.activeOrgId, name: 'Personal', role: 'owner' }
    ])
    expect(session).toMatchObject({ capabilities: { flags: CLOUD_CAPABILITY_FLAGS } })
    expect(session).not.toHaveProperty('wakeToken')
  })

  it('spends a code once and refuses a wrong verifier, nonce, state or redirect', async () => {
    const pkce = desktopPkce()
    const code = await signUpThroughDesktop(new TestBrowser(), pkce)
    const wrong = await postJson('/v1/desktop/auth/session', {
      code,
      codeVerifier: desktopPkce().codeVerifier,
      nonce: pkce.nonce,
      redirectUri: LOOPBACK_REDIRECT,
      state: pkce.state,
      localProfileId: LOCAL_PROFILE_ID
    })
    expect(wrong).toEqual({ status: 400, json: { error: 'invalid_grant' } })
    // The failed attempt spent it too.
    expect((await exchangeCode(code, pkce)).json).toEqual({ error: 'invalid_grant' })

    const fresh = desktopPkce()
    const browser = new TestBrowser()
    const second = await signUpThroughDesktop(browser, fresh, 'bo@example.test')
    expect((await exchangeCode(second, fresh)).status).toBe(200)
    expect((await exchangeCode(second, fresh)).json).toEqual({ error: 'invalid_grant' })
  })

  it('expires codes after 60 seconds', async () => {
    const pkce = desktopPkce()
    const code = await signUpThroughDesktop(new TestBrowser(), pkce)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 61_000)
    expect((await exchangeCode(code, pkce)).json).toEqual({ error: 'invalid_grant' })
  })

  it('answers capabilities, org and profile with a bearer token', async () => {
    const session = await signedInDesktop()
    const capabilities = await postJson('/v1/desktop/auth/capabilities', {}, session.accessToken)
    expect(capabilities.status).toBe(200)
    expect(capabilities.json).toMatchObject({
      cloud: { email: 'ana@example.test' },
      capabilities: { flags: { 'connector.hostKey': true } }
    })
    expect(await postJson('/v1/desktop/auth/capabilities', {})).toEqual({
      status: 401,
      json: { error: 'invalid_token' }
    })
    expect(await postJson('/v1/desktop/auth/capabilities', {}, 'tca_forged')).toMatchObject({
      status: 401
    })

    const orgId = String(session.cloud.activeOrgId)
    expect(await postJson('/v1/desktop/auth/org', { orgId }, session.accessToken)).toMatchObject({
      status: 200,
      json: { cloud: { activeOrgId: orgId } }
    })
    expect(
      await postJson('/v1/desktop/auth/org', { orgId: 'org_other' }, session.accessToken)
    ).toEqual({ status: 403, json: { error: 'org_not_found' } })

    const linked = await postJson(
      '/v1/desktop/auth/profile',
      { orgId, name: 'Trabajo', refreshToken: session.refreshToken },
      session.accessToken
    )
    expect(linked.status).toBe(200)
    expect(linked.json.refreshToken).toBe(session.refreshToken)
    expect(linked.json.accessToken).not.toBe(session.accessToken)
    expect(
      await postJson(
        '/v1/desktop/auth/profile',
        { refreshToken: 'tcr_forged' },
        session.accessToken
      )
    ).toEqual({ status: 403, json: { error: 'session_mismatch' } })
  })

  it('rotates refresh tokens, replays the same successor inside the grace, then refuses reuse', async () => {
    const session = await signedInDesktop()
    const first = await postJson('/v1/desktop/auth/refresh', {
      refreshToken: session.refreshToken,
      machineId: MACHINE_ID
    })
    expect(first.status).toBe(200)
    expect(first.json.refreshToken).not.toBe(session.refreshToken)
    expect(first.json.cloud).toMatchObject({ email: 'ana@example.test' })

    const replay = await postJson('/v1/desktop/auth/refresh', {
      refreshToken: session.refreshToken
    })
    expect(replay.status).toBe(200)
    expect(replay.json.refreshToken).toBe(first.json.refreshToken)

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + REFRESH_ROTATION_GRACE_MS + 1_000)
    expect(
      await postJson('/v1/desktop/auth/refresh', { refreshToken: session.refreshToken })
    ).toEqual({ status: 401, json: { error: 'invalid_refresh_token' } })
    // Reuse after the grace revokes the whole session, successor included.
    expect(
      await postJson('/v1/desktop/auth/refresh', { refreshToken: first.json.refreshToken })
    ).toEqual({ status: 401, json: { error: 'invalid_refresh_token' } })
    expect(await resolveAccessToken(String(first.json.accessToken))).toBeNull()
  })

  it('keeps rotating along the chain', async () => {
    const session = await signedInDesktop()
    let refreshToken = session.refreshToken
    for (let round = 0; round < 3; round++) {
      const next = await postJson('/v1/desktop/auth/refresh', { refreshToken })
      expect(next.status).toBe(200)
      refreshToken = String(next.json.refreshToken)
    }
    expect(await postJson('/v1/desktop/auth/capabilities', {}, session.accessToken)).toMatchObject({
      status: 200
    })
  })

  it('logs out: the refresh token and access token stop working, and logout stays idempotent', async () => {
    const session = await signedInDesktop()
    expect(
      await postJson(
        '/v1/desktop/auth/logout',
        { refreshToken: session.refreshToken },
        session.accessToken
      )
    ).toEqual({ status: 200, json: { ok: true } })
    expect(
      await postJson('/v1/desktop/auth/refresh', { refreshToken: session.refreshToken })
    ).toEqual({ status: 401, json: { error: 'invalid_refresh_token' } })
    expect(await postJson('/v1/desktop/auth/capabilities', {}, session.accessToken)).toMatchObject({
      status: 401
    })
    expect(
      await postJson('/v1/desktop/auth/logout', { refreshToken: session.refreshToken })
    ).toEqual({ status: 200, json: { ok: true } })
  })

  it('refuses malformed bodies with invalid_request', async () => {
    expect(await postJson('/v1/desktop/auth/session', 'not json')).toEqual({
      status: 400,
      json: { error: 'invalid_request' }
    })
    expect(await postJson('/v1/desktop/auth/session', { code: 'x' })).toEqual({
      status: 400,
      json: { error: 'invalid_request' }
    })
    expect(await postJson('/v1/desktop/auth/refresh', { refreshToken: 7 })).toEqual({
      status: 400,
      json: { error: 'invalid_request' }
    })
    expect(
      await postJson('/v1/desktop/auth/refresh', { refreshToken: 'tcr_x', machineId: 'short' })
    ).toEqual({ status: 400, json: { error: 'invalid_request' } })
  })
})

describe('authorize page guards', () => {
  it('never redirects to an unknown client or a non-loopback redirect', async () => {
    const pkce = desktopPkce()
    const browser = new TestBrowser()
    const unsafe: Record<string, string>[] = [
      { client_id: 'someone-else' },
      { redirect_uri: 'https://evil.test/auth/callback' },
      { redirect_uri: 'http://127.0.0.1:5000/other' },
      { redirect_uri: 'http://127.0.0.1.evil.test/auth/callback' }
    ]
    for (const overrides of unsafe) {
      const target = location(await browser.get(authorizeUrl(pkce, overrides)))
      expect(target.origin).toBe(CLOUD_ORIGIN)
      expect(target.pathname).toBe('/sign-in')
      expect(target.searchParams.get('error')).toMatch(/unknown_client|invalid_redirect_uri/)
    }
  })

  it('sends invalid requests back to the desktop with their state', async () => {
    const pkce = desktopPkce()
    const target = location(
      await new TestBrowser().get(authorizeUrl(pkce, { code_challenge_method: 'plain' }))
    )
    expect(`${target.origin}${target.pathname}`).toBe(LOOPBACK_REDIRECT)
    expect(target.searchParams.get('error')).toBe('invalid_request')
    expect(target.searchParams.get('state')).toBe(pkce.state)
  })

  it('accepts localhost and [::1] loopbacks', async () => {
    for (const redirect of [
      'http://localhost:4000/auth/callback',
      'http://[::1]:4000/auth/callback'
    ]) {
      const target = location(
        await new TestBrowser().get(authorizeUrl(desktopPkce(), { redirect_uri: redirect }))
      )
      expect(target.pathname).toBe('/sign-in')
      expect(target.searchParams.get('authorize')).toContain('redirect_uri')
    }
  })

  it('asks a signed-in browser to confirm, and cancel returns access_denied', async () => {
    const browser = new TestBrowser()
    await signUpThroughDesktop(browser, desktopPkce())
    const pkce = desktopPkce()
    const consent = location(await browser.get(authorizeUrl(pkce)))
    expect(consent.pathname).toBe('/authorize')
    const authorize = consent.searchParams.get('authorize') ?? ''

    const approved = location(
      await browser.postForm('/web/authorize', { authorize, decision: 'approve' })
    )
    expect(approved.searchParams.get('code')).toMatch(/^tcc_/)
    expect((await exchangeCode(approved.searchParams.get('code') ?? '', pkce)).status).toBe(200)

    const denied = location(
      await browser.postForm('/web/authorize', { authorize, decision: 'deny' })
    )
    expect(denied.searchParams.get('error')).toBe('access_denied')
    expect(denied.searchParams.get('state')).toBe(pkce.state)
  })

  it('refuses a cross-site form post', async () => {
    const { cloudFetch } = await import('./cloud-test-server')
    const response = await cloudFetch(`${CLOUD_ORIGIN}/web/sign-in`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'https://evil.test'
      },
      body: 'email=a%40b.test&password=whatever'
    })
    expect(response.status).toBe(403)
  })
})

describe('web accounts', () => {
  it('signs in with the password, refuses a wrong one, and throttles after 10 failures', async () => {
    const browser = new TestBrowser()
    await signUpThroughDesktop(browser, desktopPkce())
    const other = new TestBrowser()
    const wrong = location(
      await other.postForm('/web/sign-in', { email: 'ana@example.test', password: 'nope-nope' })
    )
    expect(wrong.searchParams.get('error')).toBe('invalid_credentials')
    const right = location(
      await other.postForm('/web/sign-in', {
        email: 'ana@example.test',
        password: 'correct horse battery'
      })
    )
    expect(right.pathname).toBe('/account')
    for (let attempt = 0; attempt < 10; attempt++) {
      await other.postForm('/web/sign-in', { email: 'ana@example.test', password: 'nope-nope' })
    }
    const throttled = location(
      await other.postForm('/web/sign-in', {
        email: 'ana@example.test',
        password: 'correct horse battery'
      })
    )
    expect(throttled.searchParams.get('error')).toBe('throttled')
  })

  it('checks at most 10 passwords of a parallel burst', async () => {
    await signUpThroughDesktop(new TestBrowser(), desktopPkce())
    const guesser = new TestBrowser()
    const errors = await Promise.all(
      Array.from({ length: 15 }, async () =>
        location(
          await guesser.postForm('/web/sign-in', { email: 'ana@example.test', password: 'nope-nope' })
        ).searchParams.get('error')
      )
    )
    expect(errors.filter((error) => error === 'invalid_credentials')).toHaveLength(10)
  })

  it('counts a whole IPv6 /64 as one address', () => {
    const key = (ip: string) => loginAttemptKey('sign-in', 'ana@example.test', ip)
    expect(key('2001:db8:0:7::1')).toBe(key('2001:0DB8::7:a:b:c:d'))
    expect(key('2001:db8:0:7::1')).not.toBe(key('2001:db8:0:8::1'))
    expect(key('192.0.2.1')).not.toBe(key('192.0.2.2'))
  })

  it('refuses a duplicate email and a short password', async () => {
    const browser = new TestBrowser()
    await signUpThroughDesktop(browser, desktopPkce())
    const taken = location(
      await new TestBrowser().postForm('/web/sign-up', {
        email: 'ANA@example.test',
        password: 'another long one'
      })
    )
    expect(taken.searchParams.get('error')).toBe('email_taken')
    const weak = location(
      await new TestBrowser().postForm('/web/sign-up', {
        email: 'c@example.test',
        password: 'short'
      })
    )
    expect(weak.searchParams.get('error')).toBe('weak_password')
  })

  it('signs out of every device', async () => {
    const browser = new TestBrowser()
    const pkce = desktopPkce()
    const session = (await exchangeCode(await signUpThroughDesktop(browser, pkce), pkce)).json
    location(await browser.postForm('/web/sign-out-everywhere', {}))
    expect(browser.cookie).toBeNull()
    expect(
      await postJson('/v1/desktop/auth/refresh', { refreshToken: session.refreshToken })
    ).toEqual({ status: 401, json: { error: 'invalid_refresh_token' } })
  })
})
