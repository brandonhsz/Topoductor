import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  CloudWebSessionCloud,
  CloudWebSessionCommand,
  CloudWebSessionPollAnswer,
  CloudWebSessionPollBody
} from './cloud-web-session-cloud-client'
import { CloudWebSessionHost, type CloudWebSessionHostDeps } from './cloud-web-session-host'
import type { QuickTunnel } from './cloudflared-quick-tunnel'

type Report = Parameters<CloudWebSessionCloud['report']>[0]

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function fakeTunnel(url = 'https://quiet-fox.trycloudflare.com') {
  const exit = deferred<void>()
  const tunnel: QuickTunnel & { stops: number; die: () => void } = {
    publicUrl: url,
    exited: exit.promise,
    stops: 0,
    stop: async () => {
      tunnel.stops += 1
      exit.resolve()
    },
    die: () => exit.resolve()
  }
  return tunnel
}

/** A cloud that hands out queued commands one poll at a time and records every report. */
function scriptedCloud() {
  const queue: CloudWebSessionCommand[][] = []
  const reports: Report[] = []
  const polls: string[][] = []
  const reposPolled: unknown[] = []
  const startedPolled: string[][] = []
  const sharesPolled: { sessionId: string; tokenHash: string }[][] = []
  const bodies: CloudWebSessionPollBody[] = []
  let idlePolls = 0
  let waiting: (() => void) | null = null
  const cloud: CloudWebSessionCloud = {
    poll: async (body, signal) => {
      polls.push(body.active)
      reposPolled.push(body.repos)
      startedPolled.push(body.startedHere.map((session) => session.sessionId))
      sharesPolled.push(body.shares)
      bodies.push(body)
      idlePolls += queue.length === 0 ? 1 : 0
      while (queue.length === 0 && !signal.aborted) {
        await new Promise<void>((resolve) => {
          waiting = resolve
          signal.addEventListener('abort', () => resolve(), { once: true })
        })
      }
      const value: CloudWebSessionPollAnswer = { v: 1, serverNow: 0, commands: queue.shift() ?? [] }
      return { status: 'ok', value }
    },
    report: async (body) => {
      reports.push(body)
      return { status: 'ok', value: null }
    }
  }
  return {
    cloud,
    reports,
    polls,
    reposPolled,
    startedPolled,
    sharesPolled,
    bodies,
    idlePolls: () => idlePolls,
    push: (...commands: CloudWebSessionCommand[]) => {
      queue.push(commands)
      waiting?.()
    }
  }
}

const NOW = 1_800_000_000_000

async function until(check: () => boolean): Promise<void> {
  await vi.waitFor(() => expect(check()).toBe(true), { timeout: 2_000, interval: 5 })
}

const hosts: CloudWebSessionHost[] = []
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.stop()))
})

function setup(overrides: Partial<CloudWebSessionHostDeps> = {}) {
  const scripted = scriptedCloud()
  const revoked: string[] = []
  const ledger: string[][] = []
  const tunnels: ReturnType<typeof fakeTunnel>[] = []
  let enabled = true
  let enabledListener: (() => void) | null = null
  let minted = 0
  let scopeListener: (() => void) | null = null
  const rescoped: { deviceId: string; askedRepoIds?: readonly string[] }[] = []
  const deps: CloudWebSessionHostDeps = {
    now: () => NOW,
    enabled: () => enabled,
    onEnabledChanged: (listener) => {
      enabledListener = listener
      return () => {
        enabledListener = null
      }
    },
    onRepoScopeChanged: (listener) => {
      scopeListener = listener
      return () => {
        scopeListener = null
      }
    },
    rescopeDevice: (deviceId, askedRepoIds) => rescoped.push({ deviceId, askedRepoIds }),
    cloud: scripted.cloud,
    machine: async () => ({
      machineId: 'm-1',
      label: 'Mac',
      platform: 'darwin-arm64',
      topoVersion: '1',
      repos: [{ id: 'repo-a', name: 'A' }]
    }),
    hasWebClient: () => true,
    listenerOrigin: () => 'http://127.0.0.1:6768',
    startTunnel: async () => {
      const tunnel = fakeTunnel()
      tunnels.push(tunnel)
      return tunnel
    },
    mintOffer: (url) => {
      minted += 1
      return {
        ok: true,
        webClientUrl: `${url.replace('wss:', 'https:')}/web-index.html`,
        deviceId: `d-${minted}`
      }
    },
    revokeDevice: (deviceId) => revoked.push(deviceId),
    seal: async (key, commandId, offer) => JSON.stringify({ key, commandId, offer }),
    shareUrl: (token) => `https://cloud.test/s#${token}`,
    deviceLedger: {
      read: async () => ['leftover'],
      write: async (ids) => {
        ledger.push(ids)
      }
    },
    log: { warn: () => {}, info: () => {} },
    ...overrides
  }
  const host = new CloudWebSessionHost(deps)
  hosts.push(host)
  return {
    host,
    ...scripted,
    revoked,
    ledger,
    tunnels,
    rescoped,
    changeRepoScope: () => scopeListener?.(),
    setEnabled: (value: boolean) => {
      enabled = value
      enabledListener?.()
    }
  }
}

const open = (id: string, sessionId = 's-1'): CloudWebSessionCommand => ({
  id,
  sessionId,
  kind: 'open',
  browserPublicKey: 'browser-key',
  expiresAt: NOW + 60 * 60_000
})

describe('CloudWebSessionHost', () => {
  it('revokes devices a crashed run left behind before polling', async () => {
    const { host, revoked, ledger, polls } = setup()
    host.start()
    await until(() => polls.length === 1)
    expect(revoked).toEqual(['leftover'])
    expect(ledger[0]).toEqual([])
  })

  it('polls again at once when the cloud wakes it during a long pause', async () => {
    let polled = 0
    const { host } = setup({
      cloud: {
        poll: async () => {
          polled += 1
          return { status: 'ok', value: { v: 1, serverNow: 0, commands: [], pausedForMs: 120_000 } }
        },
        report: async () => ({ status: 'ok', value: null })
      }
    })
    host.start()
    await until(() => polled === 1)
    host.pollNow()
    await until(() => polled === 2)
  })

  it('opens a tunnel once per session and seals a fresh link per browser', async () => {
    const { host, push, reports, tunnels, polls } = setup()
    host.start()
    push(open('c-1'))
    await until(() => reports.length === 1)
    const first = reports[0]!.results[0]
    expect(first).toMatchObject({ commandId: 'c-1', ok: true })
    const sealed: { key: string; commandId: string; offer: { webClientUrl: string } } = JSON.parse(
      first && 'sealedOffer' in first ? first.sealedOffer : '{}'
    )
    expect(sealed.key).toBe('browser-key')
    expect(sealed.offer.webClientUrl).toBe('https://quiet-fox.trycloudflare.com/web-index.html')
    expect(sealed.commandId).toBe('c-1')
    expect(reports[0]?.sessions).toEqual([{ sessionId: 's-1', state: 'ready' }])
    push(open('c-2'))
    await until(() => reports.length === 2)
    expect(tunnels).toHaveLength(1)
    expect(host.liveSessionIds()).toEqual(['s-1'])
    await until(() => polls.some((active) => active.includes('s-1')))
  })

  it('starts a session from Topo, announces it, links more browsers and stops it', async () => {
    const { host, startedPolled, sharesPolled, tunnels, revoked } = setup()
    host.start()
    const started = await host.startSession(60 * 60_000)
    expect(started).toMatchObject({ ok: true, expiresAt: NOW + 60 * 60_000 })
    await until(() => startedPolled.some((ids) => ids.includes(started.sessionId)))
    const second = await host.mintLink(started.sessionId)
    expect(second).toMatchObject({ ok: true })
    expect(tunnels).toHaveLength(1)
    const [live] = host.liveSessions()
    expect(live).toMatchObject({ sessionId: started.sessionId, expiresAt: NOW + 60 * 60_000 })
    // One reusable link per session; the cloud only ever sees its token's hash.
    const token = live?.shareUrl.split('#')[1] ?? ''
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(host.liveSessions()[0]?.shareUrl).toBe(live?.shareUrl)
    const tokenHash = createHash('sha256').update(token).digest('hex')
    await until(() =>
      sharesPolled.some((shares) =>
        shares.some(
          (share) => share.sessionId === started.sessionId && share.tokenHash === tokenHash
        )
      )
    )
    expect(JSON.stringify(sharesPolled)).not.toContain(token)
    await host.stopSession(started.sessionId)
    expect(revoked).toEqual(expect.arrayContaining(['d-1', 'd-2']))
    expect(await host.mintLink(started.sessionId)).toEqual({ ok: false, error: 'session_ended' })
  })

  it('refuses to start a session while web sessions are off', async () => {
    const { host, setEnabled } = setup()
    setEnabled(false)
    const started = await host.startSession(60_000)
    expect(started).toMatchObject({ ok: false, error: 'web_sessions_disabled' })
    expect(host.liveSessions()).toEqual([])
  })

  it('reports its repos and mints the session’s link for only the repos it names', async () => {
    const asked: (readonly string[] | undefined)[] = []
    const { host, push, reports, reposPolled } = setup({
      mintOffer: (url, _expiresAt, visibleRepoIds) => {
        asked.push(visibleRepoIds)
        return { ok: true, webClientUrl: `${url}/web-index.html`, deviceId: 'd-x' }
      }
    })
    host.start()
    push({ ...open('c-1'), visibleRepoIds: ['repo-a'] })
    push(open('c-2'))
    await until(() => reports.length === 2)
    expect(asked).toEqual([['repo-a'], undefined])
    expect(reposPolled[0]).toEqual([{ id: 'repo-a', name: 'A' }])
  })

  it('rescopes every live browser when the host changes its visible repos', async () => {
    const { host, push, reports, rescoped, changeRepoScope } = setup()
    host.start()
    push({ ...open('c-1'), visibleRepoIds: ['repo-a'] })
    await until(() => reports.length === 1)
    await host.mintLink('s-1')
    changeRepoScope()
    expect(rescoped).toEqual([
      { deviceId: 'd-1', askedRepoIds: ['repo-a'] },
      { deviceId: 'd-2', askedRepoIds: ['repo-a'] }
    ])
    await host.stop()
    changeRepoScope()
    expect(rescoped).toHaveLength(2)
  })

  it('stops the tunnel and revokes every link it handed out', async () => {
    const { host, push, reports, tunnels, revoked } = setup()
    host.start()
    push(open('c-1'))
    await until(() => reports.length === 1)
    push(open('c-2'))
    await until(() => reports.length === 2)
    push({ id: 'c-3', sessionId: 's-1', kind: 'stop', expiresAt: 0 })
    await until(() => reports.length === 3)
    expect(reports[2]?.sessions).toEqual([{ sessionId: 's-1', state: 'stopped' }])
    expect(revoked).toEqual(['leftover', 'd-1', 'd-2'])
    expect(tunnels[0]?.stops).toBe(1)
    expect(host.liveSessionIds()).toEqual([])
  })

  it('reports a tunnel that dies as a failed session', async () => {
    const { host, push, reports, tunnels, revoked } = setup()
    host.start()
    push(open('c-1'))
    await until(() => reports.length === 1)
    tunnels[0]?.die()
    await until(() => reports.length === 2)
    expect(reports[1]?.sessions).toEqual([
      { sessionId: 's-1', state: 'failed', error: 'tunnel_exited' }
    ])
    expect(revoked).toContain('d-1')
  })

  it('fails an open whose tunnel cannot start, without keeping the session', async () => {
    const { host, push, reports } = setup({
      startTunnel: async () => {
        throw new Error('cloudflared_download_failed')
      }
    })
    host.start()
    push(open('c-1'))
    await until(() => reports.length === 1)
    expect(reports[0]).toMatchObject({
      results: [{ commandId: 'c-1', ok: false, error: 'cloudflared_download_failed' }],
      sessions: [{ sessionId: 's-1', state: 'failed', error: 'cloudflared_download_failed' }]
    })
    expect(host.liveSessionIds()).toEqual([])
  })

  it('refuses expired opens and hosts without the web client', async () => {
    const noClient = setup({ hasWebClient: () => false })
    noClient.host.start()
    noClient.push(open('c-1'))
    await until(() => noClient.reports.length === 1)
    expect(noClient.reports[0]?.results[0]).toMatchObject({
      ok: false,
      error: 'host_without_web_client'
    })

    const expired = setup()
    expired.host.start()
    expired.push({ ...open('c-2'), expiresAt: NOW - 1 })
    await until(() => expired.reports.length === 1)
    expect(expired.reports[0]?.results[0]).toMatchObject({ ok: false, error: 'session_ended' })
    expect(expired.tunnels).toHaveLength(0)
  })

  it('handles a re-leased command only once', async () => {
    const { host, push, reports, tunnels, idlePolls } = setup()
    host.start()
    push(open('c-1'), open('c-1'))
    await until(() => reports.length === 1)
    const idleBefore = idlePolls()
    push(open('c-1'))
    await until(() => idlePolls() > idleBefore)
    expect(reports).toHaveLength(1)
    expect(tunnels).toHaveLength(1)
  })

  it('ends every session when the host owner turns the setting off', async () => {
    const { host, push, reports, tunnels, setEnabled } = setup()
    host.start()
    push(open('c-1'))
    await until(() => reports.length === 1)
    setEnabled(false)
    await until(() => reports.length === 2)
    expect(reports[1]?.sessions).toEqual([{ sessionId: 's-1', state: 'stopped' }])
    expect(tunnels[0]?.stops).toBe(1)
  })

  it('holds every link of a private-folder session to its folder, whatever a later open asks', async () => {
    const asked: { repoIds?: readonly string[]; folder?: { name: string; sessionId: string } }[] =
      []
    const { host, push, reports, rescoped, changeRepoScope } = setup({
      mintOffer: (url, _expiresAt, repoIds, folder) => {
        asked.push({ repoIds, folder })
        return { ok: true, webClientUrl: `${url}/web-index.html`, deviceId: `d-${asked.length}` }
      }
    })
    host.start()
    push({ ...open('c-1'), visibleRepoIds: ['repo-a'], privateFolder: { name: 'Ana' } })
    await until(() => reports.length === 1)
    push(open('c-2'))
    await until(() => reports.length === 2)
    await host.mintLink('s-1')
    const folder = { name: 'Ana', sessionId: 's-1' }
    expect(asked).toEqual([
      { repoIds: undefined, folder },
      { repoIds: undefined, folder },
      { repoIds: undefined, folder }
    ])
    expect(host.liveSessions()[0]).toMatchObject({ sessionId: 's-1', privateFolderName: 'Ana' })
    changeRepoScope()
    expect(rescoped).toEqual([])
  })

  it('tells the cloud it holds private folders and which session it started for one', async () => {
    const folders: (string | undefined)[] = []
    const { host, bodies } = setup({
      mintOffer: (url, _expiresAt, _repoIds, folder) => {
        folders.push(folder?.name)
        return { ok: true, webClientUrl: `${url}/web-index.html`, deviceId: 'd-1' }
      }
    })
    host.start()
    const started = await host.startSession(60_000, 'Bob')
    expect(started.ok).toBe(true)
    expect(folders).toEqual(['Bob'])
    await until(() =>
      bodies.some((body) =>
        body.startedHere.some(
          (session) =>
            session.sessionId === started.sessionId && session.privateFolderName === 'Bob'
        )
      )
    )
    expect(bodies.every((body) => body.privateFolders === true)).toBe(true)
  })

  it('fails the open when the folder cannot be made, and opens nothing wider instead', async () => {
    const { host, push, reports } = setup({
      mintOffer: () => ({ ok: false, error: 'private_folder_unavailable' })
    })
    host.start()
    push({ ...open('c-1'), privateFolder: { name: 'Ana' } })
    await until(() => reports.length === 1)
    expect(reports[0]?.results[0]).toEqual({
      commandId: 'c-1',
      ok: false,
      error: 'private_folder_unavailable'
    })
  })
})
