// The live web sessions on this host: one quick tunnel each, the pairing links handed out through
// it, and everything revoked when a session stops, expires or its tunnel dies.
import type { QuickTunnel } from './cloudflared-quick-tunnel'
import type { CloudWebSessionStateReport } from './cloud-web-session-cloud-client'

const MAX_TIMER_MS = 2 ** 31 - 1

export type CloudWebSessionMintedOffer =
  | { ok: true; webClientUrl: string; deviceId: string }
  | { ok: false; error: string }

/** A link into a session that shows these repos, or that works in one person's own folder workspace. */
export type CloudWebSessionMintOffer = (
  url: string,
  expiresAt: number,
  repoIds?: readonly string[],
  privateFolder?: { name: string; sessionId: string }
) => CloudWebSessionMintedOffer | Promise<CloudWebSessionMintedOffer>

export type CloudWebSessionEndReport = Omit<CloudWebSessionStateReport, 'sessionId'> | null

export type CloudWebSessionTunnelDeps = {
  /** The loopback http origin of the runtime listener, or null while it is down. */
  listenerOrigin: () => string | null
  startTunnel: (origin: string) => Promise<QuickTunnel>
  mintOffer: CloudWebSessionMintOffer
  revokeDevice: (deviceId: string) => void
  /** Remembers which devices belong to live sessions, so a crash's leftovers are revoked at start. */
  deviceLedger: { read: () => Promise<string[]>; write: (deviceIds: string[]) => Promise<void> }
  now: () => number
  log: Pick<Console, 'warn' | 'info'>
}

type LiveSession = {
  sessionId: string
  expiresAt: number
  tunnel: Promise<QuickTunnel>
  deviceIds: Set<string>
  /** The repos the cloud asked this session to show; the host's own list still wins. */
  askedRepoIds?: readonly string[]
  /** Fixed by the session's first link: every later link, the share link's too, is held to it. */
  privateFolderName?: string
  expiryTimer: ReturnType<typeof setTimeout> | null
  ended: boolean
}

export type CloudWebSessionSummary = {
  sessionId: string
  expiresAt: number
  privateFolderName?: string
}

export class CloudWebSessionTunnels {
  private readonly sessions = new Map<string, LiveSession>()
  ledgerWrites: Promise<void> = Promise.resolve()

  constructor(
    private readonly deps: CloudWebSessionTunnelDeps,
    /** A session ended on its own (expiry, tunnel exit) or was stopped; null reports nothing. */
    private readonly onEnded: (sessionId: string, report: CloudWebSessionEndReport) => Promise<void>
  ) {}

  ids(): string[] {
    return [...this.sessions.keys()]
  }

  list(): CloudWebSessionSummary[] {
    return [...this.sessions.values()].map(({ sessionId, expiresAt, privateFolderName }) => ({
      sessionId,
      expiresAt,
      ...(privateFolderName ? { privateFolderName } : {})
    }))
  }

  /** Every browser let into a live projects session, to rescope when the host's repo choice
   *  changes; a private folder's browsers see no repos at all. */
  devices(): { deviceId: string; askedRepoIds?: readonly string[] }[] {
    return [...this.sessions.values()]
      .filter((session) => session.privateFolderName === undefined)
      .flatMap((session) =>
        [...session.deviceIds].map((deviceId) => ({ deviceId, askedRepoIds: session.askedRepoIds }))
      )
  }

  revokeLeftoverDevices(): Promise<void> {
    this.ledgerWrites = (async () => {
      const leftovers = await this.deps.deviceLedger.read().catch(() => [])
      for (const deviceId of leftovers) {
        this.deps.revokeDevice(deviceId)
      }
      if (leftovers.length > 0) {
        await this.deps.deviceLedger.write([]).catch(() => undefined)
      }
    })()
    return this.ledgerWrites
  }

  /** A fresh pairing link into the session, its tunnel started on first use. */
  async mintLink(
    sessionId: string,
    expiresAt: number,
    repoIds?: readonly string[],
    privateFolderName?: string
  ): Promise<CloudWebSessionMintedOffer & { expiresAt?: number }> {
    const session = this.ensure(sessionId, expiresAt, privateFolderName)
    session.askedRepoIds ??= repoIds
    const tunnel = await session.tunnel
    if (session.ended) {
      return { ok: false, error: 'session_ended' }
    }
    const minted = await this.deps.mintOffer(
      tunnel.publicUrl.replace(/^https:/, 'wss:'),
      session.expiresAt,
      session.privateFolderName === undefined ? repoIds : undefined,
      session.privateFolderName === undefined
        ? undefined
        : { name: session.privateFolderName, sessionId }
    )
    if (session.ended) {
      if (minted.ok) {
        this.deps.revokeDevice(minted.deviceId)
      }
      return { ok: false, error: 'session_ended' }
    }
    if (minted.ok) {
      session.deviceIds.add(minted.deviceId)
      this.saveLedger()
    }
    return minted.ok ? { ...minted, expiresAt: session.expiresAt } : minted
  }

  async end(sessionId: string, report: CloudWebSessionEndReport): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (session && !session.ended) {
      session.ended = true
      this.sessions.delete(sessionId)
      if (session.expiryTimer) {
        clearTimeout(session.expiryTimer)
      }
      for (const deviceId of session.deviceIds) {
        this.deps.revokeDevice(deviceId)
      }
      this.saveLedger()
      await session.tunnel.then(
        (tunnel) => tunnel.stop(),
        () => undefined
      )
    }
    await this.onEnded(sessionId, report)
  }

  endAll(report: CloudWebSessionEndReport): Promise<void> {
    return Promise.all(this.ids().map((id) => this.end(id, report))).then(() => undefined)
  }

  has(sessionId: string): boolean {
    return this.sessions.has(sessionId)
  }

  /** Writes queue behind each other so an older snapshot never lands last. */
  private saveLedger(): void {
    const deviceIds = [...this.sessions.values()].flatMap((s) => [...s.deviceIds])
    this.ledgerWrites = this.ledgerWrites
      .then(() => this.deps.deviceLedger.write(deviceIds))
      .catch((error: unknown) =>
        this.deps.log.warn('[cloud-web-sessions] ledger write failed', error)
      )
  }

  private ensure(sessionId: string, expiresAt: number, privateFolderName?: string): LiveSession {
    const existing = this.sessions.get(sessionId)
    if (existing) {
      return existing
    }
    const origin = this.deps.listenerOrigin()
    const session: LiveSession = {
      sessionId,
      expiresAt,
      tunnel: origin
        ? this.deps.startTunnel(origin)
        : Promise.reject(new Error('runtime_listener_unavailable')),
      deviceIds: new Set(),
      ...(privateFolderName ? { privateFolderName } : {}),
      expiryTimer: null,
      ended: false
    }
    this.sessions.set(sessionId, session)
    session.expiryTimer = setTimeout(
      () => void this.end(sessionId, { state: 'stopped' }),
      Math.min(MAX_TIMER_MS, Math.max(0, expiresAt - this.deps.now()))
    )
    session.expiryTimer.unref?.()
    session.tunnel.then(
      (tunnel) => {
        void tunnel.exited.then(() => {
          if (!session.ended) {
            void this.end(sessionId, { state: 'failed', error: 'tunnel_exited' })
          }
        })
      },
      // A tunnel that never came up ends the session; the open that waited on it reports why.
      () => void this.end(sessionId, null)
    )
    return session
  }
}
