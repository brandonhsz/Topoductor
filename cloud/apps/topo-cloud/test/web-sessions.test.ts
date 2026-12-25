import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowserKey, openSealedOffer } from '../app/sessions/web-session-seal'
import { CLOUD_ORIGIN, cloudFetch, freshCloudDatabasePerTest } from './cloud-test-server'
import {
  desktopPkce,
  exchangeCode,
  MACHINE_ID,
  postJson,
  signUpThroughDesktop,
  TestBrowser
} from './browser-session'

freshCloudDatabasePerTest()

beforeEach(() => {
  process.env.TOPO_WEB_SESSIONS_POLL_HOLD_MS = '0'
  process.env.TOPO_WEB_SESSIONS_POLL_PAUSE_MS = '4000'
  process.env.TOPO_WEB_SESSIONS_POLL_IDLE_PAUSE_MS = '6000'
})

afterEach(() => {
  vi.useRealTimers()
  delete process.env.TOPO_WEB_SESSIONS_POLL_HOLD_MS
  delete process.env.TOPO_WEB_SESSIONS_POLL_PAUSE_MS
  delete process.env.TOPO_WEB_SESSIONS_POLL_IDLE_PAUSE_MS
})

const subtle = globalThis.crypto.subtle
const b64url = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(new Uint8Array(bytes)).toString('base64url')

// What the host does (src/main side): seals the offer to the browser's key for one command.
async function sealLikeHost(browserPublicKey: string, commandId: string, offer: object): Promise<string> {
  const ecdh = { name: 'ECDH', namedCurve: 'P-256' } as const
  const browserKey = await subtle.importKey('raw', Buffer.from(browserPublicKey, 'base64url'), ecdh, false, [])
  const ephemeral = await subtle.generateKey(ecdh, true, ['deriveBits'])
  const shared = await subtle.deriveBits({ name: 'ECDH', public: browserKey }, ephemeral.privateKey, 256)
  const ikm = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  const key = await subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode('topo-cloud-web-session-v1'),
      info: new TextEncoder().encode(commandId)
    },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  )
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(offer)))
  return JSON.stringify({
    v: 1,
    epk: b64url(await subtle.exportKey('raw', ephemeral.publicKey)),
    iv: b64url(iv),
    ct: b64url(ct)
  })
}

async function signedIn(email = 'ana@example.test') {
  const browser = new TestBrowser()
  const pkce = desktopPkce()
  const session = (await exchangeCode(await signUpThroughDesktop(browser, pkce, email), pkce)).json
  return { browser, accessToken: String(session.accessToken) }
}

function hostPoll(accessToken: string, overrides: Record<string, unknown> = {}) {
  return postJson(
    '/v1/web-sessions/host/poll',
    {
      v: 1,
      machineId: MACHINE_ID,
      label: 'Topoductor',
      platform: 'darwin',
      topoVersion: '1.4.322',
      webClient: true,
      active: [],
      ...overrides
    },
    accessToken
  )
}

function hostResults(accessToken: string, body: Record<string, unknown>) {
  return postJson('/v1/web-sessions/host/results', { v: 1, machineId: MACHINE_ID, results: [], sessions: [], ...body }, accessToken)
}

async function web(browser: TestBrowser, path: string, init: { method?: string; body?: unknown; origin?: string } = {}) {
  const response = await cloudFetch(`${CLOUD_ORIGIN}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...(browser.cookie ? { cookie: browser.cookie } : {}),
      ...(init.method === 'POST' ? { origin: init.origin ?? CLOUD_ORIGIN } : {}),
      ...(init.body ? { 'content-type': 'application/json' } : {})
    },
    ...(init.body ? { body: JSON.stringify(init.body) } : {})
  })
  return { status: response.status, json: (await response.json()) as Record<string, unknown> }
}

type Command = {
  id: string
  sessionId: string
  kind: string
  browserPublicKey?: string
  visibleRepoIds?: string[]
  privateFolder?: { name: string }
  expiresAt: number
}

describe('web sessions', () => {
  it('seals on the host and opens in the browser', async () => {
    const key = await createBrowserKey()
    expect(key.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/)
    const sealed = await sealLikeHost(key.publicKey, 'wsc_1', { webClientUrl: 'https://a.trycloudflare.com/web-index.html#pairing=x', expiresAt: 5 })
    expect(await openSealedOffer(sealed, key.privateKey, 'wsc_1')).toEqual({
      webClientUrl: 'https://a.trycloudflare.com/web-index.html#pairing=x',
      expiresAt: 5
    })
    await expect(openSealedOffer(sealed, key.privateKey, 'wsc_2')).rejects.toThrow()
  })

  it('starts, opens and stops a session through the host', async () => {
    const { browser, accessToken } = await signedIn()
    const first = await hostPoll(accessToken)
    expect(first.status).toBe(200)
    expect(first.json.commands).toEqual([])
    // No session on the host: the longer idle pause.
    expect(first.json.pausedForMs).toBe(6000)

    const listed = await web(browser, '/web/sessions')
    expect(listed.json.hosts).toMatchObject([{ machineId: MACHINE_ID, label: 'Topoductor', online: true, webClient: true }])

    const key = await createBrowserKey()
    const started = await web(browser, '/web/sessions', {
      method: 'POST',
      body: { machineId: MACHINE_ID, ttlMinutes: 120, browserPublicKey: key.publicKey }
    })
    expect(started.status).toBe(200)
    const { sessionId, commandId } = started.json as { sessionId: string; commandId: string }

    const pending = await web(browser, `/web/sessions/commands/${commandId}`)
    expect(pending.json).toMatchObject({ state: 'pending', session: { id: sessionId, state: 'starting' } })

    const polled = await hostPoll(accessToken)
    const commands = polled.json.commands as Command[]
    expect(commands).toHaveLength(1)
    expect(commands[0]).toMatchObject({ id: commandId, sessionId, kind: 'open', browserPublicKey: key.publicKey })
    // Leased: a second poll right away does not hand it out again.
    expect((await hostPoll(accessToken)).json.commands).toEqual([])

    const url = 'https://b.trycloudflare.com/web-index.html#pairing=topo'
    const sealedOffer = await sealLikeHost(key.publicKey, commandId, { webClientUrl: url, expiresAt: commands[0]!.expiresAt })
    expect(
      (
        await hostResults(accessToken, {
          results: [{ commandId, ok: true, sealedOffer }, { commandId: 'reconcile-x', ok: true, sealedOffer: 'x' }],
          sessions: [{ sessionId, state: 'ready' }]
        })
      ).status
    ).toBe(200)

    const done = await web(browser, `/web/sessions/commands/${commandId}`)
    expect(done.json).toMatchObject({ state: 'done', session: { state: 'ready' } })
    expect((await openSealedOffer(String(done.json.sealedOffer), key.privateKey, commandId)).webClientUrl).toBe(url)

    const again = await createBrowserKey()
    const reopened = await web(browser, `/web/sessions/${sessionId}/open`, { method: 'POST', body: { browserPublicKey: again.publicKey } })
    expect(reopened.status).toBe(200)
    const reopenCommands = (await hostPoll(accessToken, { active: [sessionId] })).json.commands as Command[]
    expect(reopenCommands).toMatchObject([{ id: reopened.json.commandId, kind: 'open', browserPublicKey: again.publicKey }])
    // A host running a session polls sooner, so a browser opening its link waits less.
    expect((await hostPoll(accessToken, { active: [sessionId] })).json.pausedForMs).toBe(4000)
    await hostResults(accessToken, { results: [{ commandId: reopened.json.commandId, ok: false, error: 'tunnel_failed' }] })
    expect((await web(browser, `/web/sessions/commands/${reopened.json.commandId}`)).json).toMatchObject({ state: 'failed', error: 'tunnel_failed' })

    expect((await web(browser, `/web/sessions/${sessionId}/stop`, { method: 'POST' })).json).toEqual({ ok: true })
    const stopCommands = (await hostPoll(accessToken, { active: [sessionId] })).json.commands as Command[]
    expect(stopCommands).toMatchObject([{ sessionId, kind: 'stop' }])
    expect(stopCommands.some((c) => c.id.startsWith('reconcile-'))).toBe(false)
    // The host reports only the session's end; that settles its stop command too.
    await hostResults(accessToken, { sessions: [{ sessionId, state: 'stopped' }] })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 60_000)
    expect((await hostPoll(accessToken, { active: [] })).json.commands).toEqual([])
    vi.useRealTimers()
    // A late ready never revives it.
    await hostResults(accessToken, { sessions: [{ sessionId, state: 'ready' }] })
    const after = await web(browser, '/web/sessions')
    expect(after.json.sessions).toMatchObject([{ id: sessionId, state: 'stopped', hostLabel: 'Topoductor' }])
    expect((await web(browser, `/web/sessions/${sessionId}/open`, { method: 'POST', body: { browserPublicKey: again.publicKey } })).status).toBe(409)
  })

  it('reconciles sessions the host runs but the cloud ended or never knew', async () => {
    const { browser, accessToken } = await signedIn()
    await hostPoll(accessToken)
    const key = await createBrowserKey()
    const { sessionId } = (
      await web(browser, '/web/sessions', { method: 'POST', body: { machineId: MACHINE_ID, ttlMinutes: 30, browserPublicKey: key.publicKey } })
    ).json
    const commands = (await hostPoll(accessToken, { active: [sessionId, 'wss_unknown'] })).json.commands as Command[]
    expect(commands).toEqual([
      expect.objectContaining({ kind: 'open', sessionId }),
      { id: 'reconcile-wss_unknown', sessionId: 'wss_unknown', kind: 'stop', expiresAt: 0 }
    ])
    // Expired: refused, listed as stopped, and the host is told to stop it.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 31 * 60_000)
    await hostPoll(accessToken)
    expect((await web(browser, `/web/sessions/${sessionId}/open`, { method: 'POST', body: { browserPublicKey: key.publicKey } })).json.error).toBe('session_ended')
    expect((await web(browser, '/web/sessions')).json.sessions).toMatchObject([{ id: sessionId, state: 'stopped' }])
    expect((await hostPoll(accessToken, { active: [sessionId] })).json.commands).toEqual([
      { id: `reconcile-${sessionId}`, sessionId, kind: 'stop', expiresAt: 0 }
    ])
  })

  it('lists a session the host started from Topo, keeps it running and stops it from this page', async () => {
    const { browser, accessToken } = await signedIn()
    const started = { sessionId: 'wss_from_topo', expiresAt: Date.now() + 60 * 60_000 }
    const commands = (await hostPoll(accessToken, { active: [started.sessionId], startedHere: [started] })).json
      .commands as Command[]
    expect(commands).toEqual([])
    expect((await web(browser, '/web/sessions')).json.sessions).toMatchObject([{ id: started.sessionId, state: 'ready' }])
    expect((await web(browser, `/web/sessions/${started.sessionId}/stop`, { method: 'POST' })).status).toBe(200)
    expect((await hostPoll(accessToken, { active: [started.sessionId], startedHere: [started] })).json.commands).toEqual([
      expect.objectContaining({ kind: 'stop', sessionId: started.sessionId })
    ])
  })

  it('refuses a mismatched machine, offline hosts, foreign origins and other accounts', async () => {
    const ana = await signedIn()
    const ben = await signedIn('ben@example.test')
    expect((await hostPoll(ana.accessToken, { machineId: 'machine_other_000000000' })).json.error).toBe('machine_mismatch')
    const key = await createBrowserKey()
    const start = { machineId: MACHINE_ID, ttlMinutes: 60, browserPublicKey: key.publicKey }
    expect((await web(ana.browser, '/web/sessions', { method: 'POST', body: start })).json.error).toBe('host_unknown')
    await hostPoll(ana.accessToken)
    expect((await web(ana.browser, '/web/sessions', { method: 'POST', body: start, origin: 'https://evil.test' })).status).toBe(403)
    expect((await web(ana.browser, '/web/sessions', { method: 'POST', body: { ...start, ttlMinutes: 7 } })).status).toBe(400)
    expect((await web(new TestBrowser(), '/web/sessions')).status).toBe(401)

    const { sessionId, commandId } = (await web(ana.browser, '/web/sessions', { method: 'POST', body: start })).json
    // Ben sees none of it and his host never gets Ana's commands.
    expect((await web(ben.browser, '/web/sessions')).json).toEqual({ hosts: [], sessions: [] })
    expect((await web(ben.browser, `/web/sessions/commands/${commandId}`)).status).toBe(404)
    expect((await web(ben.browser, `/web/sessions/${sessionId}/stop`, { method: 'POST' })).status).toBe(404)
    expect((await hostPoll(ben.accessToken)).json.commands).toEqual([])
    await hostResults(ben.accessToken, { results: [{ commandId, ok: true, sealedOffer: 'forged' }], sessions: [{ sessionId, state: 'failed' }] })
    expect((await web(ana.browser, `/web/sessions/commands/${commandId}`)).json).toMatchObject({ state: 'pending', session: { state: 'starting' } })

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 46_000)
    expect((await web(ana.browser, '/web/sessions', { method: 'POST', body: start })).json.error).toBe('host_offline')
    // Stopping with the host gone ends it at once.
    await web(ana.browser, `/web/sessions/${sessionId}/stop`, { method: 'POST' })
    expect((await web(ana.browser, '/web/sessions')).json.sessions).toMatchObject([{ id: sessionId, state: 'stopped' }])
  })

  it('caps live sessions at five', async () => {
    const { browser, accessToken } = await signedIn()
    await hostPoll(accessToken)
    const key = await createBrowserKey()
    const start = { machineId: MACHINE_ID, ttlMinutes: 60, browserPublicKey: key.publicKey }
    for (let index = 0; index < 5; index++) {
      expect((await web(browser, '/web/sessions', { method: 'POST', body: start })).status).toBe(200)
    }
    expect((await web(browser, '/web/sessions', { method: 'POST', body: start })).json.error).toBe('too_many_sessions')
  })

  it('reports host repos and carries a session allowlist on its open commands only', async () => {
    const { browser, accessToken } = await signedIn()
    await hostPoll(accessToken)
    expect((await web(browser, '/web/sessions')).json.hosts).toMatchObject([{ repos: null }])
    const repos = [
      { id: 'repo-a', name: 'alpha' },
      { id: 'repo-b', name: 'beta' }
    ]
    expect((await hostPoll(accessToken, { repos })).status).toBe(200)
    expect((await web(browser, '/web/sessions')).json.hosts).toMatchObject([{ repos }])

    const key = await createBrowserKey()
    const start = { machineId: MACHINE_ID, ttlMinutes: 60, browserPublicKey: key.publicKey }
    const limited = (await web(browser, '/web/sessions', { method: 'POST', body: { ...start, visibleRepoIds: ['repo-b'] } })).json
    const open = (await web(browser, '/web/sessions', { method: 'POST', body: { ...start, visibleRepoIds: [] } })).json
    const commands = (await hostPoll(accessToken, { repos })).json.commands as Command[]
    expect(commands.find((c) => c.sessionId === limited.sessionId)).toMatchObject({ kind: 'open', visibleRepoIds: ['repo-b'] })
    expect(commands.find((c) => c.sessionId === open.sessionId)).not.toHaveProperty('visibleRepoIds')

    // A reopen inherits the allowlist; the stop never carries it.
    const reopened = await web(browser, `/web/sessions/${limited.sessionId}/open`, { method: 'POST', body: { browserPublicKey: key.publicKey } })
    expect((await hostPoll(accessToken)).json.commands).toMatchObject([{ id: reopened.json.commandId, visibleRepoIds: ['repo-b'] }])
    await web(browser, `/web/sessions/${limited.sessionId}/stop`, { method: 'POST' })
    const stops = (await hostPoll(accessToken, { active: [limited.sessionId] })).json.commands as Command[]
    expect(stops).toMatchObject([{ kind: 'stop', sessionId: limited.sessionId }])
    expect(stops[0]).not.toHaveProperty('visibleRepoIds')

    // An older host omits repos: unknown again.
    await hostPoll(accessToken)
    expect((await web(browser, '/web/sessions')).json.hosts).toMatchObject([{ repos: null }])
  })

  it('validates repo report and allowlist limits', async () => {
    const { browser, accessToken } = await signedIn()
    const many = Array.from({ length: 201 }, (_, index) => ({ id: `r${index}`, name: `n${index}` }))
    expect((await hostPoll(accessToken, { repos: many })).status).toBe(400)
    expect((await hostPoll(accessToken, { repos: [{ id: 'x'.repeat(301), name: 'n' }] })).status).toBe(400)
    expect((await hostPoll(accessToken, { repos: [{ id: 'a', name: 'n'.repeat(201) }] })).status).toBe(400)
    const widest = Array.from({ length: 200 }, (_, index) => ({ id: `${index}`.padEnd(300, 'x'), name: 'n'.repeat(200) }))
    expect((await hostPoll(accessToken, { repos: widest })).status).toBe(200)

    const key = await createBrowserKey()
    const start = { machineId: MACHINE_ID, ttlMinutes: 60, browserPublicKey: key.publicKey }
    const ids = (count: number, length = 10) => Array.from({ length: count }, (_, index) => `${index}`.padEnd(length, 'x'))
    expect((await web(browser, '/web/sessions', { method: 'POST', body: { ...start, visibleRepoIds: ids(201) } })).status).toBe(400)
    expect((await web(browser, '/web/sessions', { method: 'POST', body: { ...start, visibleRepoIds: ids(1, 301) } })).status).toBe(400)
    expect((await web(browser, '/web/sessions', { method: 'POST', body: { ...start, visibleRepoIds: [''] } })).status).toBe(400)
    expect((await web(browser, '/web/sessions', { method: 'POST', body: { ...start, visibleRepoIds: ids(200, 300) } })).status).toBe(200)
  })

  it('starts a private-folder session only on a host that holds one, and never with repos', async () => {
    const { browser, accessToken } = await signedIn()
    const key = await createBrowserKey()
    const start = { machineId: MACHINE_ID, ttlMinutes: 60, browserPublicKey: key.publicKey }
    // An older host would drop the name and open its projects instead.
    await hostPoll(accessToken)
    expect((await web(browser, '/web/sessions')).json.hosts).toMatchObject([{ privateFolders: false }])
    const refused = await web(browser, '/web/sessions', { method: 'POST', body: { ...start, privateFolderName: 'Ana' } })
    expect(refused).toMatchObject({ status: 409, json: { error: 'host_without_private_folders' } })

    await hostPoll(accessToken, { privateFolders: true })
    expect((await web(browser, '/web/sessions')).json.hosts).toMatchObject([{ privateFolders: true }])
    const both = await web(browser, '/web/sessions', {
      method: 'POST',
      body: { ...start, privateFolderName: 'Ana', visibleRepoIds: ['repo-a'] }
    })
    expect(both).toMatchObject({ status: 400, json: { error: 'private_folder_or_repos' } })
    for (const privateFolderName of ['', '   ', '../..', 'x'.repeat(49)]) {
      expect((await web(browser, '/web/sessions', { method: 'POST', body: { ...start, privateFolderName } })).status).toBe(400)
    }

    const folder = (await web(browser, '/web/sessions', { method: 'POST', body: { ...start, privateFolderName: ' Ana ' } })).json
    const projects = (await web(browser, '/web/sessions', { method: 'POST', body: start })).json
    const commands = (await hostPoll(accessToken, { privateFolders: true })).json.commands as Command[]
    expect(commands.find((c) => c.sessionId === folder.sessionId)).toMatchObject({ kind: 'open', privateFolder: { name: 'Ana' } })
    expect(commands.find((c) => c.sessionId === projects.sessionId)).not.toHaveProperty('privateFolder')
    expect((await web(browser, '/web/sessions')).json.sessions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: folder.sessionId, privateFolderName: 'Ana' }),
        expect.objectContaining({ id: projects.sessionId, privateFolderName: null })
      ])
    )

    // Every later open of that session, the share link's too, carries the folder; its stop does not.
    const reopened = await web(browser, `/web/sessions/${folder.sessionId}/open`, { method: 'POST', body: { browserPublicKey: key.publicKey } })
    expect((await hostPoll(accessToken, { privateFolders: true })).json.commands).toMatchObject([
      { id: reopened.json.commandId, privateFolder: { name: 'Ana' } }
    ])
    await web(browser, `/web/sessions/${folder.sessionId}/stop`, { method: 'POST' })
    const stops = (await hostPoll(accessToken, { privateFolders: true, active: [folder.sessionId] })).json.commands as Command[]
    expect(stops[0]).not.toHaveProperty('privateFolder')
  })

  it('never hands a private-folder open to a host that no longer holds private folders', async () => {
    const { browser, accessToken } = await signedIn()
    const key = await createBrowserKey()
    const start = { machineId: MACHINE_ID, ttlMinutes: 60, browserPublicKey: key.publicKey }
    await hostPoll(accessToken, { privateFolders: true })
    const folder = (await web(browser, '/web/sessions', { method: 'POST', body: { ...start, privateFolderName: 'Ana' } })).json
    const projects = (await web(browser, '/web/sessions', { method: 'POST', body: start })).json

    // An older Topo on the same machine polls: it would drop the folder and open every project.
    const older = (await hostPoll(accessToken)).json.commands as Command[]
    expect(older.map((c) => c.id)).toEqual([projects.commandId])
    expect((await web(browser, `/web/sessions/commands/${folder.commandId}`)).json).toMatchObject({
      state: 'failed',
      error: 'host_without_private_folders'
    })
    expect((await hostPoll(accessToken, { privateFolders: true })).json.commands).toEqual([])

    const reopen = () =>
      web(browser, `/web/sessions/${folder.sessionId}/open`, { method: 'POST', body: { browserPublicKey: key.publicKey } })
    await hostPoll(accessToken)
    expect(await reopen()).toMatchObject({ status: 409, json: { error: 'host_without_private_folders' } })
    await hostPoll(accessToken, { privateFolders: true })
    const reopened = await reopen()
    expect(reopened.status).toBe(200)
    expect((await hostPoll(accessToken, { privateFolders: true })).json.commands).toMatchObject([
      { id: reopened.json.commandId, privateFolder: { name: 'Ana' } }
    ])
  })

  it('lists a private-folder session the host started from Topo with its person', async () => {
    const { browser, accessToken } = await signedIn()
    const started = { sessionId: 'wss_folder_from_topo', expiresAt: Date.now() + 60 * 60_000, privateFolderName: 'Bob' }
    await hostPoll(accessToken, { privateFolders: true, active: [started.sessionId], startedHere: [started] })
    expect((await web(browser, '/web/sessions')).json.sessions).toMatchObject([
      { id: started.sessionId, privateFolderName: 'Bob' }
    ])
  })
})
