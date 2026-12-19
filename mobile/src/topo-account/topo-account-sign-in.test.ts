import { randomBytes as nodeRandomBytes } from 'node:crypto'
import { sha256 } from '@noble/hashes/sha256'
import { describe, expect, it, vi } from 'vitest'
import {
  base64UrlBytes,
  signInToTopoAccount,
  type TopoAccountSignInDeps
} from './topo-account-sign-in'

const MACHINE_ID = 'phone-machine-id-0001'

type Route = (body: Record<string, unknown>) => { status: number; json: unknown }

function fakeCloud(routes: Record<string, Route | Route[]>) {
  const calls: { path: string; body: Record<string, unknown> }[] = []
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    calls.push({ path, body })
    const route = routes[path]
    const handler = Array.isArray(route) ? route.shift() : route
    if (!handler) {
      return new Response(null, { status: 404 })
    }
    const answer = handler(body)
    return new Response(JSON.stringify(answer.json), { status: answer.status })
  })
  let clock = 1_000_000
  const deps: TopoAccountSignInDeps = {
    apiBaseUrl: 'https://cloud.test',
    fetch: fetch as unknown as typeof globalThis.fetch,
    randomBytes: (length) => new Uint8Array(nodeRandomBytes(length)),
    sleep: async (ms) => {
      clock += ms
    },
    now: () => clock
  }
  return { deps, calls }
}

const started = {
  status: 201,
  json: {
    requestId: 'req-1',
    claimToken: 'claim-1',
    userCode: 'ABCD-EFGH',
    verificationUrl: 'https://cloud.test/server-sign-in?code=ABCD-EFGH',
    intervalSeconds: 5,
    expiresInSeconds: 600
  }
}

const sessionAnswer = {
  status: 200,
  json: {
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    expiresAt: 5_000_000,
    cloud: { userId: 'user-1', email: 'me@example.com', displayName: 'Me' },
    organizations: [],
    capabilities: { flags: { 'account.devices': true }, refreshedAt: 1 }
  }
}

function run(deps: TopoAccountSignInDeps, onCode = vi.fn()) {
  return signInToTopoAccount(deps, {
    machineId: MACHINE_ID,
    machineLabel: 'Pixel 9',
    machinePlatform: 'android',
    signal: new AbortController().signal,
    onCode
  })
}

describe('signInToTopoAccount', () => {
  it('shows the code, waits for approval and redeems it with the PKCE verifier', async () => {
    const { deps, calls } = fakeCloud({
      '/v1/server-sign-in/requests': () => started,
      '/v1/server-sign-in/requests/poll': [
        () => ({ status: 200, json: { status: 'pending' } }),
        () => ({ status: 200, json: { status: 'slow_down', intervalSeconds: 10 } }),
        () => ({
          status: 200,
          json: { status: 'approved', code: 'code-1', redirectUri: 'https://cloud.test/cb' }
        })
      ],
      '/v1/desktop/auth/session': () => sessionAnswer
    })
    const onCode = vi.fn()

    const outcome = await run(deps, onCode)

    expect(onCode).toHaveBeenCalledWith({
      userCode: 'ABCD-EFGH',
      verificationUrl: 'https://cloud.test/server-sign-in?code=ABCD-EFGH'
    })
    expect(outcome).toEqual({
      status: 'signed-in',
      session: {
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresAt: 5_000_000,
        userId: 'user-1',
        email: 'me@example.com',
        displayName: 'Me',
        flags: { 'account.devices': true }
      }
    })
    const request = calls[0]!.body
    expect(request).toMatchObject({
      clientId: 'topo-mobile',
      codeChallengeMethod: 'S256',
      machineLabel: 'Pixel 9',
      machinePlatform: 'android',
      localProfileId: 'default'
    })
    const exchange = calls.find((call) => call.path === '/v1/desktop/auth/session')!.body
    expect(exchange).toMatchObject({
      code: 'code-1',
      redirectUri: 'https://cloud.test/cb',
      machineId: MACHINE_ID,
      state: request.state,
      nonce: request.nonce,
      localProfileId: 'default'
    })
    const challenge = base64UrlBytes(
      sha256(new TextEncoder().encode(String(exchange.codeVerifier)))
    )
    expect(challenge).toBe(request.codeChallenge)
    expect(String(exchange.codeVerifier)).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const poll = calls.find((call) => call.path === '/v1/server-sign-in/requests/poll')
    expect(poll?.body).toEqual({ requestId: 'req-1', claimToken: 'claim-1' })
  })

  it.each(['denied', 'expired'] as const)('ends without a session when %s', async (status) => {
    const { deps, calls } = fakeCloud({
      '/v1/server-sign-in/requests': () => started,
      '/v1/server-sign-in/requests/poll': () => ({ status: 200, json: { status } })
    })

    await expect(run(deps)).resolves.toEqual({ status })
    expect(calls.some((call) => call.path === '/v1/desktop/auth/session')).toBe(false)
  })

  it('gives up as expired once the request outlives its expiry', async () => {
    const { deps } = fakeCloud({
      '/v1/server-sign-in/requests': () => started,
      '/v1/server-sign-in/requests/poll': () => ({ status: 200, json: { status: 'pending' } })
    })

    await expect(run(deps)).resolves.toEqual({ status: 'expired' })
  })
})
