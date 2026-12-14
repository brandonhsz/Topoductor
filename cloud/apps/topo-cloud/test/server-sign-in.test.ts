import { afterEach, describe, expect, it, vi } from 'vitest'
import { CLOUD_ORIGIN, cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'
import {
  desktopPkce,
  location,
  postJson,
  signUpThroughDesktop,
  TestBrowser
} from './browser-session'

freshCloudDatabasePerTest()

afterEach(() => {
  vi.useRealTimers()
})

function requestBody(pkce: ReturnType<typeof desktopPkce>, extra: Record<string, unknown> = {}) {
  return {
    clientId: 'orca-server',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    state: pkce.state,
    nonce: pkce.nonce,
    scope: 'openid profile email offline_access',
    machineLabel: 'mac-mini',
    machinePlatform: 'macos',
    localProfileId: 'profile-server',
    ...extra
  }
}

function advance(ms: number) {
  vi.setSystemTime(Date.now() + ms)
}

describe('server sign-in', () => {
  it('probes known clients only', async () => {
    for (const [client, status] of [
      ['orca-server', 200],
      ['topo-desktop', 200],
      ['unknown', 404]
    ] as const) {
      const response = await cloudFetch(`${CLOUD_ORIGIN}/v1/desktop/auth/clients/${client}`)
      expect(response.status).toBe(status)
    }
  })

  it('approves in the browser, hands the host a code, and exchanges it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const pkce = desktopPkce()
    const started = await postJson(
      '/v1/server-sign-in/requests',
      requestBody(pkce, { previousEmail: 'old@example.test', linkedBotNames: ['Ops'] })
    )
    expect(started.status).toBe(200)
    expect(started.json).toMatchObject({ intervalSeconds: 5, expiresInSeconds: 600 })
    expect(started.json.userCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
    const verification = new URL(String(started.json.verificationUrl))
    expect(verification.origin).toBe(CLOUD_ORIGIN)
    expect(verification.searchParams.get('user_code')).toBe(started.json.userCode)
    const claim = { requestId: started.json.requestId, claimToken: started.json.claimToken }

    advance(5_000)
    expect((await postJson('/v1/server-sign-in/requests/poll', claim)).json).toEqual({
      status: 'pending'
    })
    expect((await postJson('/v1/server-sign-in/requests/poll', claim)).json).toEqual({
      status: 'slow_down',
      intervalSeconds: 10
    })

    const browser = new TestBrowser()
    await signUpThroughDesktop(browser, desktopPkce())
    const approved = location(
      await browser.postForm('/web/server-sign-in', {
        user_code: String(started.json.userCode),
        decision: 'approve'
      })
    )
    expect(approved.searchParams.get('result')).toBe('approved')

    advance(10_000)
    const poll = await postJson('/v1/server-sign-in/requests/poll', claim)
    expect(poll.json).toMatchObject({
      status: 'approved',
      redirectUri: `${CLOUD_ORIGIN}/v1/desktop/auth/server-sign-in/code`
    })
    const session = await postJson('/v1/desktop/auth/session', {
      code: poll.json.code,
      codeVerifier: pkce.codeVerifier,
      nonce: pkce.nonce,
      redirectUri: poll.json.redirectUri,
      state: pkce.state,
      localProfileId: 'profile-server'
    })
    expect(session.status).toBe(200)
    expect(session.json.cloud).toMatchObject({ email: 'ana@example.test' })

    advance(10_000)
    expect((await postJson('/v1/server-sign-in/requests/poll', claim)).json).toEqual({
      status: 'expired'
    })
  })

  it('reports denial, close and expiry', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const browser = new TestBrowser()
    await signUpThroughDesktop(browser, desktopPkce())

    const denied = (await postJson('/v1/server-sign-in/requests', requestBody(desktopPkce()))).json
    await browser.postForm('/web/server-sign-in', {
      user_code: String(denied.userCode),
      decision: 'deny'
    })
    const deniedClaim = { requestId: denied.requestId, claimToken: denied.claimToken }
    expect((await postJson('/v1/server-sign-in/requests/poll', deniedClaim)).json).toEqual({
      status: 'denied'
    })

    const closed = (await postJson('/v1/server-sign-in/requests', requestBody(desktopPkce()))).json
    const closedClaim = { requestId: closed.requestId, claimToken: closed.claimToken }
    expect((await postJson('/v1/server-sign-in/requests/close', closedClaim)).json).toEqual({
      ok: true
    })
    expect((await postJson('/v1/server-sign-in/requests/poll', closedClaim)).json).toEqual({
      status: 'expired'
    })
    const late = location(
      await browser.postForm('/web/server-sign-in', {
        user_code: String(closed.userCode),
        decision: 'approve'
      })
    )
    expect(late.searchParams.get('result')).toBe('not_found')

    const old = (await postJson('/v1/server-sign-in/requests', requestBody(desktopPkce()))).json
    advance(601_000)
    expect(
      (
        await postJson('/v1/server-sign-in/requests/poll', {
          requestId: old.requestId,
          claimToken: old.claimToken
        })
      ).json
    ).toEqual({ status: 'expired' })
  })

  it('refuses bad requests and unknown claims', async () => {
    const pkce = desktopPkce()
    expect(
      await postJson('/v1/server-sign-in/requests', requestBody(pkce, { unexpected: true }))
    ).toEqual({ status: 400, json: { error: 'invalid_request' } })
    expect(
      await postJson('/v1/server-sign-in/requests', requestBody(pkce, { clientId: 'nope' }))
    ).toEqual({ status: 400, json: { error: 'unauthorized_client' } })
    expect(
      await postJson(
        '/v1/server-sign-in/requests',
        requestBody(pkce, { codeChallengeMethod: 'plain' })
      )
    ).toMatchObject({ status: 400 })
    const started = (await postJson('/v1/server-sign-in/requests', requestBody(pkce))).json
    expect(
      await postJson('/v1/server-sign-in/requests/poll', {
        requestId: started.requestId,
        claimToken: 'tcs_wrong'
      })
    ).toEqual({ status: 404, json: { error: 'not_found' } })
  })

  it('sends a signed-out approver to sign in first', async () => {
    const response = await new TestBrowser().postForm('/web/server-sign-in', {
      user_code: 'ABCD-EFGH',
      decision: 'approve'
    })
    const target = location(response)
    expect(target.pathname).toBe('/sign-in')
    expect(target.searchParams.get('next')).toBe('/server-sign-in?user_code=ABCD-EFGH')
  })
})
