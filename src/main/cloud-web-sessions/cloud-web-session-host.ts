// Runs Topo Cloud's temporary web sessions on this host: one quick tunnel per session, a pairing
// link per browser that opens it, and everything revoked when the session stops or expires.
import { randomBytes } from 'node:crypto'
import { delayUnlessAborted } from '../../shared/concurrency/abort-aware-delay'
import { waitWhileBackgroundSuspended } from '../power/system-power-lifecycle'
import type { QuickTunnel } from './cloudflared-quick-tunnel'
import {
  CloudWebSessionTunnels,
  type CloudWebSessionEndReport,
  type CloudWebSessionMintedOffer,
  type CloudWebSessionMintOffer,
  type CloudWebSessionSummary
} from './cloud-web-session-tunnels'
import type {
  CloudWebSessionCloud,
  CloudWebSessionCommand,
  CloudWebSessionCommandResult,
  CloudWebSessionRepo,
  CloudWebSessionStateReport
} from './cloud-web-session-cloud-client'
import type { CloudWebSessionOffer } from './cloud-web-session-offer-seal'
import { CloudWebSessionShareLinks } from './cloud-web-session-share-links'

const SIGNED_OUT_RETRY_MS = 60_000
const MIN_FAILURE_RETRY_MS = 5_000
const MAX_FAILURE_RETRY_MS = 60_000
const MAX_TIMER_MS = 2 ** 31 - 1
const ERROR_TEXT_MAX = 400

export type { CloudWebSessionMintedOffer, CloudWebSessionSummary }

export type CloudWebSessionHostDeps = {
  enabled: () => boolean
  onEnabledChanged: (listener: () => void) => () => void
  /** Fires when the host's choice of visible repos changes, so live browsers follow it at once. */
  onRepoScopeChanged: (listener: () => void) => () => void
  rescopeDevice: (deviceId: string, askedRepoIds?: readonly string[]) => void
  cloud: CloudWebSessionCloud
  machine: () => Promise<{
    machineId: string
    label: string
    platform: string
    topoVersion: string
    repos: CloudWebSessionRepo[]
  }>
  hasWebClient: () => boolean
  /** The loopback http origin of the runtime listener, or null while it is down. */
  listenerOrigin: () => string | null
  startTunnel: (origin: string) => Promise<QuickTunnel>
  mintOffer: CloudWebSessionMintOffer
  revokeDevice: (deviceId: string) => void
  seal: (
    browserPublicKey: string,
    commandId: string,
    offer: CloudWebSessionOffer
  ) => Promise<string>
  /** Remembers which devices belong to live sessions, so a crash's leftovers are revoked at start. */
  deviceLedger: { read: () => Promise<string[]>; write: (deviceIds: string[]) => Promise<void> }
  /** The cloud page that opens a session for whoever holds its share token. */
  shareUrl: (token: string) => string
  now?: () => number
  log?: Pick<Console, 'warn' | 'info'>
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, ERROR_TEXT_MAX)
}

export class CloudWebSessionHost {
  private readonly tunnels: CloudWebSessionTunnels
  // Sessions started from Topo, by expiry, announced on each poll so the cloud lists them.
  private readonly startedHere = new Map<string, number>()
  // Those of them with a person's private folder, by that person's name.
  private readonly startedFolders = new Map<string, string>()
  private readonly handledCommands = new Set<string>()
  private readonly shares: CloudWebSessionShareLinks
  private loop: AbortController | null = null
  private wake: AbortController = new AbortController()
  private unsubscribe: (() => void) | null = null
  private unsubscribeScope: (() => void) | null = null
  private readonly now: () => number
  private readonly log: Pick<Console, 'warn' | 'info'>

  constructor(private readonly deps: CloudWebSessionHostDeps) {
    this.now = deps.now ?? Date.now
    this.log = deps.log ?? console
    this.shares = new CloudWebSessionShareLinks(deps.shareUrl)
    this.tunnels = new CloudWebSessionTunnels(
      { ...deps, now: this.now, log: this.log },
      (id, report) => this.reportEnded(id, report)
    )
  }

  start(): void {
    if (this.loop) {
      return
    }
    void this.tunnels.revokeLeftoverDevices()
    this.loop = new AbortController()
    this.unsubscribe = this.deps.onEnabledChanged(() => this.wake.abort())
    this.unsubscribeScope = this.deps.onRepoScopeChanged(() => this.rescope())
    void this.run(this.loop.signal)
  }

  async stop(): Promise<void> {
    this.loop?.abort()
    this.loop = null
    this.unsubscribe?.()
    this.unsubscribe = null
    this.unsubscribeScope?.()
    this.unsubscribeScope = null
    this.wake.abort()
    await this.tunnels.endAll(null)
  }

  /** The cloud woke this host (a browser is opening a session): poll now instead of after the pause. */
  pollNow(): void {
    this.wake.abort()
  }

  liveSessionIds(): string[] {
    return this.tunnels.ids()
  }

  liveSessions(): (CloudWebSessionSummary & { shareUrl: string })[] {
    return this.tunnels
      .list()
      .map((session) => ({ ...session, shareUrl: this.shares.url(session.sessionId) }))
  }

  /** A session started from Topo's own Settings; the cloud learns of it on the next poll. With a
   *  name, every link into it works in that person's own folder workspace. */
  startSession(
    ttlMs: number,
    privateFolderName?: string
  ): Promise<CloudWebSessionMintedOffer & { sessionId: string; expiresAt?: number }> {
    const sessionId = `wss_${randomBytes(16).toString('base64url')}`
    this.startedHere.set(sessionId, this.now() + ttlMs)
    if (privateFolderName) {
      this.startedFolders.set(sessionId, privateFolderName)
    }
    return this.mintLink(sessionId).then(async (minted) => {
      if (!minted.ok) {
        await this.stopSession(sessionId)
      }
      return { ...minted, sessionId }
    })
  }

  /** Another browser's link into a live session. */
  async mintLink(sessionId: string): Promise<CloudWebSessionMintedOffer & { expiresAt?: number }> {
    const expiresAt =
      this.startedHere.get(sessionId) ??
      this.tunnels.list().find((session) => session.sessionId === sessionId)?.expiresAt
    if (!this.deps.enabled() || expiresAt === undefined) {
      this.forgetStarted(sessionId)
      return { ok: false, error: this.deps.enabled() ? 'session_ended' : 'web_sessions_disabled' }
    }
    if (!this.deps.hasWebClient()) {
      this.forgetStarted(sessionId)
      return { ok: false, error: 'host_without_web_client' }
    }
    const minted = await this.tunnels.mintLink(
      sessionId,
      expiresAt,
      undefined,
      this.startedFolders.get(sessionId)
    )
    this.wake.abort()
    return minted
  }

  private forgetStarted(sessionId: string): void {
    this.startedHere.delete(sessionId)
    this.startedFolders.delete(sessionId)
  }

  stopSession(sessionId: string): Promise<void> {
    return this.tunnels.end(sessionId, { state: 'stopped' })
  }

  private rescope(): void {
    for (const { deviceId, askedRepoIds } of this.tunnels.devices()) {
      this.deps.rescopeDevice(deviceId, askedRepoIds)
    }
  }

  /** The loop's signal, also aborted when the setting flips, so a held poll or pause ends at once. */
  private wakeable(signal: AbortSignal): AbortSignal {
    if (this.wake.signal.aborted) {
      this.wake = new AbortController()
    }
    return AbortSignal.any([signal, this.wake.signal])
  }

  private async pause(ms: number, signal: AbortSignal): Promise<void> {
    await delayUnlessAborted(ms, this.wakeable(signal))
  }

  private async run(signal: AbortSignal): Promise<void> {
    await this.tunnels.ledgerWrites
    let failures = 0
    while (!signal.aborted) {
      if (!this.deps.enabled()) {
        await this.tunnels.endAll({ state: 'stopped' })
        await this.pause(MAX_TIMER_MS, signal)
        continue
      }
      // An asleep host serves no browser; the cloud sees it go offline and polls resume on wake.
      await waitWhileBackgroundSuspended(signal)
      const machine = await this.deps.machine().catch(() => null)
      if (!machine) {
        await this.pause(MIN_FAILURE_RETRY_MS, signal)
        continue
      }
      const pollSignal = this.wakeable(signal)
      const answer = await this.deps.cloud.poll(
        {
          ...machine,
          webClient: this.deps.hasWebClient(),
          active: this.liveSessionIds(),
          startedHere: [...this.startedHere].map(([sessionId, expiresAt]) => {
            const privateFolderName = this.startedFolders.get(sessionId)
            return { sessionId, expiresAt, ...(privateFolderName ? { privateFolderName } : {}) }
          }),
          shares: this.shares.hashes(this.liveSessionIds()),
          privateFolders: true
        },
        pollSignal
      )
      if (signal.aborted) {
        return
      }
      if (pollSignal.aborted) {
        continue
      }
      if (answer.status === 'signed-out') {
        failures = 0
        await this.pause(SIGNED_OUT_RETRY_MS, signal)
        continue
      }
      if (answer.status === 'failed') {
        failures += 1
        this.log.warn(`[cloud-web-sessions] poll failed: ${answer.error}`)
        await this.pause(
          Math.min(MAX_FAILURE_RETRY_MS, MIN_FAILURE_RETRY_MS * 2 ** (failures - 1)),
          signal
        )
        continue
      }
      failures = 0
      for (const command of answer.value.commands) {
        if (!this.handledCommands.has(command.id)) {
          this.handledCommands.add(command.id)
          void this.handle(command, machine.machineId)
        }
      }
      // Bound the dedupe set; the cloud never re-leases a command it saw completed.
      if (this.handledCommands.size > 512) {
        this.handledCommands.clear()
      }
      if (answer.value.pausedForMs) {
        await this.pause(answer.value.pausedForMs, signal)
      }
    }
  }

  private async handle(command: CloudWebSessionCommand, machineId: string): Promise<void> {
    if (command.kind === 'stop') {
      await this.tunnels.end(command.sessionId, { state: 'stopped' })
      return
    }
    const result = await this.open(command).catch(
      (error: unknown): CloudWebSessionCommandResult => ({
        commandId: command.id,
        ok: false,
        error: errorText(error)
      })
    )
    const sessionReports: CloudWebSessionStateReport[] = result.ok
      ? [{ sessionId: command.sessionId, state: 'ready' }]
      : this.tunnels.has(command.sessionId)
        ? []
        : [{ sessionId: command.sessionId, state: 'failed', error: result.error }]
    await this.report(machineId, [result], sessionReports)
  }

  private async open(command: CloudWebSessionCommand): Promise<CloudWebSessionCommandResult> {
    if (!command.browserPublicKey) {
      return { commandId: command.id, ok: false, error: 'missing_browser_key' }
    }
    if (command.expiresAt <= this.now()) {
      return { commandId: command.id, ok: false, error: 'session_ended' }
    }
    if (!this.deps.hasWebClient()) {
      return { commandId: command.id, ok: false, error: 'host_without_web_client' }
    }
    const minted = await this.tunnels.mintLink(
      command.sessionId,
      command.expiresAt,
      command.visibleRepoIds,
      command.privateFolder?.name
    )
    if (!minted.ok) {
      return { commandId: command.id, ok: false, error: minted.error }
    }
    const sealedOffer = await this.deps.seal(command.browserPublicKey, command.id, {
      webClientUrl: minted.webClientUrl,
      expiresAt: minted.expiresAt ?? command.expiresAt
    })
    return { commandId: command.id, ok: true, sealedOffer }
  }

  private async reportEnded(sessionId: string, report: CloudWebSessionEndReport): Promise<void> {
    this.forgetStarted(sessionId)
    this.shares.forget(sessionId)
    const machineId = report ? (await this.deps.machine().catch(() => null))?.machineId : undefined
    if (report && machineId) {
      await this.report(machineId, [], [{ sessionId, ...report }])
    }
  }

  private async report(
    machineId: string,
    results: CloudWebSessionCommandResult[],
    sessions: CloudWebSessionStateReport[]
  ): Promise<void> {
    const answer = await this.deps.cloud.report({ machineId, results, sessions })
    if (answer.status !== 'ok') {
      const why = answer.status === 'failed' ? answer.error : 'signed out'
      this.log.warn(`[cloud-web-sessions] report failed: ${why}`)
    }
  }
}
