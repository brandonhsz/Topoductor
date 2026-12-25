import { createHash, randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowserKey } from '../app/sessions/web-session-seal'
import { SHARE_OPENS_PER_WINDOW } from '../src/web-sessions/web-session-share'
import { CLOUD_ORIGIN, cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'
import { desktopPkce, exchangeCode, MACHINE_ID, postJson, signUpThroughDesktop, TestBrowser } from './browser-session'

freshCloudDatabasePerTest()

beforeEach(() => {
  process.env.TOPO_WEB_SESSIONS_POLL_HOLD_MS = '0'
  process.env.TOPO_WEB_SESSIONS_POLL_PAUSE_MS = '4000'
  process.env.TOPO_WEB_SESSIONS_POLL_IDLE_PAUSE_MS = '4000'
})

afterEach(() => {
  vi.useRealTimers()
  delete process.env.TOPO_WEB_SESSIONS_POLL_HOLD_MS
  delete process.env.TOPO_WEB_SESSIONS_POLL_PAUSE_MS
  delete process.env.TOPO_WEB_SESSIONS_POLL_IDLE_PAUSE_MS
})

async function hostAccessToken(email = 'ana@example.test'): Promise<string> {
  const pkce = desktopPkce()
  const session = (await exchangeCode(await signUpThroughDesktop(new TestBrowser(), pkce, email), pkce)).json
  return String(session.accessToken)
}

function hostPoll(accessToken: string, overrides: Record<string, unknown> = {}) {
  return postJson(
    '/v1/web-sessions/host/poll',
    { v: 1, machineId: MACHINE_ID, label: 'Topoductor', platform: 'darwin', topoVersion: '1.4.338', webClient: true, active: [], ...overrides },
    accessToken
  )
}

// A visitor: no cookie, only the token from the link.
async function share(path: 'open' | 'command', body: object, origin = CLOUD_ORIGIN) {
  const response = await cloudFetch(`${CLOUD_ORIGIN}/v1/web-sessions/share/${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
  return { status: response.status, json: (await response.json()) as Record<string, unknown> }
}

const newToken = () => randomBytes(32).toString('base64url')
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex')

describe('web session share links', () => {
  it('opens a session started from Topo for anyone holding its token', async () => {
    const accessToken = await hostAccessToken()
    const token = newToken()
    const session = { sessionId: 'wss_shared', expiresAt: Date.now() + 60 * 60_000 }
    await hostPoll(accessToken, {
      active: [session.sessionId],
      startedHere: [session],
      shares: [{ sessionId: session.sessionId, tokenHash: hashOf(token) }]
    })

    const key = await createBrowserKey()
    const opened = await share('open', { token, browserPublicKey: key.publicKey })
    expect(opened.status).toBe(200)
    const commandId = String(opened.json.commandId)
    expect((await share('command', { token, commandId })).json).toEqual({ state: 'pending' })
    expect((await hostPoll(accessToken, { active: [session.sessionId] })).json.commands).toMatchObject([
      { id: commandId, sessionId: session.sessionId, kind: 'open', browserPublicKey: key.publicKey }
    ])
    await postJson(
      '/v1/web-sessions/host/results',
      { v: 1, machineId: MACHINE_ID, results: [{ commandId, ok: true, sealedOffer: 'sealed' }], sessions: [] },
      accessToken
    )
    expect((await share('command', { token, commandId })).json).toEqual({ state: 'done', sealedOffer: 'sealed' })

    // Another token, another origin or another session's command get nothing.
    expect((await share('open', { token: newToken(), browserPublicKey: key.publicKey })).status).toBe(404)
    expect((await share('open', { token, browserPublicKey: key.publicKey }, 'https://evil.test')).status).toBe(403)
    expect((await share('open', { token: 'short', browserPublicKey: key.publicKey })).status).toBe(400)
    expect((await share('command', { token, commandId: 'wsc_other' })).status).toBe(404)
  })

  it('never binds a hash to another account or host, and refuses ended or offline sessions', async () => {
    const ana = await hostAccessToken()
    const ben = await hostAccessToken('ben@example.test')
    const token = newToken()
    const session = { sessionId: 'wss_ana', expiresAt: Date.now() + 30 * 60_000 }
    await hostPoll(ana, { active: [session.sessionId], startedHere: [session] })
    await hostPoll(ben, { shares: [{ sessionId: session.sessionId, tokenHash: hashOf(token) }] })
    const key = await createBrowserKey()
    expect((await share('open', { token, browserPublicKey: key.publicKey })).status).toBe(404)

    await hostPoll(ana, { active: [session.sessionId], shares: [{ sessionId: session.sessionId, tokenHash: hashOf(token) }] })
    expect((await share('open', { token, browserPublicKey: key.publicKey })).status).toBe(200)

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 46_000)
    expect((await share('open', { token, browserPublicKey: key.publicKey })).json.error).toBe('host_offline')
    vi.setSystemTime(Date.now() + 31 * 60_000)
    await hostPoll(ana)
    expect((await share('open', { token, browserPublicKey: key.publicKey })).json.error).toBe('session_ended')
  })

  it('opens a private-folder session through its link only on a host that holds private folders', async () => {
    const accessToken = await hostAccessToken()
    const token = newToken()
    const session = { sessionId: 'wss_folder', expiresAt: Date.now() + 60 * 60_000, privateFolderName: 'Ana' }
    const shares = [{ sessionId: session.sessionId, tokenHash: hashOf(token) }]
    await hostPoll(accessToken, { privateFolders: true, active: [session.sessionId], startedHere: [session], shares })
    const key = await createBrowserKey()
    const queued = await share('open', { token, browserPublicKey: key.publicKey })
    expect(queued.status).toBe(200)

    // An older Topo polls before the new one: the queued open fails rather than open every project.
    expect((await hostPoll(accessToken, { active: [session.sessionId] })).json.commands).toEqual([])
    expect((await share('command', { token, commandId: String(queued.json.commandId) })).json).toEqual({
      state: 'failed',
      error: 'host_without_private_folders'
    })
    expect(await share('open', { token, browserPublicKey: key.publicKey })).toMatchObject({
      status: 409,
      json: { error: 'host_without_private_folders' }
    })

    await hostPoll(accessToken, { privateFolders: true, active: [session.sessionId] })
    const opened = await share('open', { token, browserPublicKey: key.publicKey })
    expect((await hostPoll(accessToken, { privateFolders: true, active: [session.sessionId] })).json.commands).toMatchObject([
      { id: opened.json.commandId, kind: 'open', privateFolder: { name: 'Ana' } }
    ])
  })

  it('limits how often one link opens', async () => {
    const accessToken = await hostAccessToken()
    const token = newToken()
    const session = { sessionId: 'wss_busy', expiresAt: Date.now() + 60 * 60_000 }
    await hostPoll(accessToken, { active: [session.sessionId], startedHere: [session], shares: [{ sessionId: session.sessionId, tokenHash: hashOf(token) }] })
    const key = await createBrowserKey()
    for (let index = 0; index < SHARE_OPENS_PER_WINDOW; index++) {
      expect((await share('open', { token, browserPublicKey: key.publicKey })).status).toBe(200)
    }
    expect((await share('open', { token, browserPublicKey: key.publicKey })).json.error).toBe('too_many_opens')
  })
})
