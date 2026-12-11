// Runs Topo Cloud's temporary web sessions on this host: one quick tunnel per session, a pairing
// link per browser that opens it, and everything revoked when the session stops or expires.
import { delayUnlessAborted } from '../../shared/concurrency/abort-aware-delay'
import type { QuickTunnel } from './cloudflared-quick-tunnel'
import type {
  CloudWebSessionCloud,
  CloudWebSessionCommand,
  CloudWebSessionCommandResult,
  CloudWebSessionRepo,
  CloudWebSessionStateReport
} from './cloud-web-session-cloud-client'
import type { CloudWebSessionOffer } from './cloud-web-session-offer-seal'

const SIGNED_OUT_RETRY_MS = 60_000
const MIN_FAILURE_RETRY_MS = 5_000
const MAX_FAILURE_RETRY_MS = 60_000
const MAX_TIMER_MS = 2 ** 31 - 1
const ERROR_TEXT_MAX = 400

export type CloudWebSessionMintedOffer =
  | { ok: true; webClientUrl: string; deviceId: string }
  | { ok: false; error: string }

export type CloudWebSessionHostDeps = {
  enabled: () => boolean
  onEnabledChanged: (listener: () => void) => () => void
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
  mintOffer: (
    url: string,
    expiresAt: number,
    repoIds?: readonly string[]
  ) => CloudWebSessionMintedOffer
  revokeDevice: (deviceId: string) => void
  seal: (
    browserPublicKey: string,
    commandId: string,
    offer: CloudWebSessionOffer
  ) => Promise<string>
  /** Remembers which devices belong to live sessions, so a crash's leftovers are revoked at start. */
  deviceLedger: { read: () => Promise<string[]>; write: (deviceIds: string[]) => Promise<void> }
  now?: () => number
  log?: Pick<Console, 'warn' | 'info'>
}

type LiveSession = {
  sessionId: string
  expiresAt: number
  tunnel: Promise<QuickTunnel>
  deviceIds: Set<string>
  expiryTimer: ReturnType<typeof setTimeout> | null
  ended: boolean
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, ERROR_TEXT_MAX)
}

export class CloudWebSessionHost {
  private readonly sessions = new Map<string, LiveSession>()
  private ledgerWrites: Promise<void> = Promise.resolve()
  private readonly handledCommands = new Set<string>()
  private loop: AbortController | null = null
  private wake: AbortController = new AbortController()
  private unsubscribe: (() => void) | null = null
  private readonly now: () => number
  private readonly log: Pick<Console, 'warn' | 'info'>

  constructor(private readonly deps: CloudWebSessionHostDeps) {
    this.now = deps.now ?? Date.now
    this.log = deps.log ?? console
  }

  start(): void {
    if (this.loop) {
      return
    }
    this.ledgerWrites = this.revokeLeftoverDevices()
    this.loop = new AbortController()
    this.unsubscribe = this.deps.onEnabledChanged(() => this.wake.abort())
    void this.run(this.loop.signal)
  }

  async stop(): Promise<void> {
    this.loop?.abort()
    this.loop = null
    this.unsubscribe?.()
    this.unsubscribe = null
    this.wake.abort()
    await Promise.all([...this.sessions.keys()].map((id) => this.endSession(id, null)))
  }

  liveSessionIds(): string[] {
    return [...this.sessions.keys()]
  }

  private async revokeLeftoverDevices(): Promise<void> {
    const leftovers = await this.deps.deviceLedger.read().catch(() => [])
    for (const deviceId of leftovers) {
      this.deps.revokeDevice(deviceId)
    }
    if (leftovers.length > 0) {
      await this.deps.deviceLedger.write([]).catch(() => undefined)
    }
  }

  /** Writes queue behind each other so an older snapshot never lands last. */
  private saveLedger(): void {
    const deviceIds = [...this.sessions.values()].flatMap((s) => [...s.deviceIds])
    this.ledgerWrites = this.ledgerWrites
      .then(() => this.deps.deviceLedger.write(deviceIds))
      .catch((error: unknown) => this.log.warn('[cloud-web-sessions] ledger write failed', error))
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
    await this.ledgerWrites
    let failures = 0
    while (!signal.aborted) {
      if (!this.deps.enabled()) {
        await Promise.all(
          [...this.sessions.keys()].map((id) => this.endSession(id, { state: 'stopped' }))
        )
        await this.pause(MAX_TIMER_MS, signal)
        continue
      }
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
          active: this.liveSessionIds()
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
      await this.endSession(command.sessionId, { state: 'stopped' }, machineId)
      return
    }
    const result = await this.open(command).catch(
      (error: unknown): CloudWebSessionCommandResult => ({
        commandId: command.id,
        ok: false,
        error: errorText(error)
      })
    )
    const session = this.sessions.get(command.sessionId)
    const sessionReports: CloudWebSessionStateReport[] = result.ok
      ? [{ sessionId: command.sessionId, state: 'ready' }]
      : session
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
    const session = this.ensureSession(command.sessionId, command.expiresAt)
    const tunnel = await session.tunnel
    if (session.ended) {
      return { commandId: command.id, ok: false, error: 'session_ended' }
    }
    const minted = this.deps.mintOffer(
      tunnel.publicUrl.replace(/^https:/, 'wss:'),
      session.expiresAt,
      command.visibleRepoIds
    )
    if (!minted.ok) {
      return { commandId: command.id, ok: false, error: minted.error }
    }
    session.deviceIds.add(minted.deviceId)
    this.saveLedger()
    const sealedOffer = await this.deps.seal(command.browserPublicKey, command.id, {
      webClientUrl: minted.webClientUrl,
      expiresAt: session.expiresAt
    })
    return { commandId: command.id, ok: true, sealedOffer }
  }

  private ensureSession(sessionId: string, expiresAt: number): LiveSession {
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
      expiryTimer: null,
      ended: false
    }
    this.sessions.set(sessionId, session)
    session.expiryTimer = setTimeout(
      () => void this.endSession(sessionId, { state: 'stopped' }),
      Math.min(MAX_TIMER_MS, Math.max(0, expiresAt - this.now()))
    )
    session.expiryTimer.unref?.()
    session.tunnel.then(
      (tunnel) => {
        void tunnel.exited.then(() => {
          if (!session.ended) {
            void this.endSession(sessionId, { state: 'failed', error: 'tunnel_exited' })
          }
        })
      },
      // A tunnel that never came up ends the session; the open that waited on it reports why.
      () => void this.endSession(sessionId, null)
    )
    return session
  }

  private async endSession(
    sessionId: string,
    report: Omit<CloudWebSessionStateReport, 'sessionId'> | null,
    knownMachineId?: string
  ): Promise<void> {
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
    if (report) {
      const machineId = knownMachineId ?? (await this.deps.machine().catch(() => null))?.machineId
      if (machineId) {
        await this.report(machineId, [], [{ sessionId, ...report }])
      }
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
