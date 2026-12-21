import {
  applyStatements,
  CHANGES_PER_ROUND,
  readChangeSet,
  type TableShape
} from './change-capture.js'
import { ChangeReturn } from './change-return.js'
import { copyPrimary } from './full-copy.js'
import {
  PrimaryConnection,
  PrimaryUnavailableError,
  type PrimaryClient
} from './primary-connection.js'
import type { SqlResult, SqlStatement, StandbyMode, StandbyStore } from './standby-store.js'

export type StandbyTimings = {
  heartbeatMs: number
  schemaCheckMs: number
  /** How long Turso must answer without a miss before it takes over again. */
  healthyBeforeReturnMs: number
  /** Gap between the two probes that confirm an outage. */
  confirmProbeMs: number
  /** A probe slower than this counts as no answer. */
  probeTimeoutMs: number
  /** An older copy than this, when Turso went down, is never promoted. */
  maxStaleMs: number
}

export const DEFAULT_TIMINGS: StandbyTimings = {
  heartbeatMs: 15_000,
  schemaCheckMs: 60 * 60_000,
  healthyBeforeReturnMs: 5 * 60_000,
  confirmProbeMs: 300,
  probeTimeoutMs: 2_500,
  maxStaleMs: 10 * 60_000
}

// Rows inserted on Fly start past ids Turso may have handed out just before it went down.
const SEQUENCE_GAP = 10_000
// A copy that keeps failing must not spend the read quota this service exists to survive.
const COPY_RETRY_MS = 10 * 60_000
const MIGRATIONS_TABLE = 'schema_migrations'
const TRIM_EVERY_MS = 60 * 60_000

export class WrongModeError extends Error {
  constructor(readonly mode: StandbyMode) {
    super(`mode is ${mode}`)
  }
}

/**
 * Keeps a copy of Turso current and decides who serves. It promotes the copy only when a caller
 * reports a failure this service sees too, so a cut between two parties never splits the data.
 */
export class StandbyCoordinator {
  private readonly primary: PrimaryConnection
  private tables = new Map<string, TableShape>()
  private lastHeartbeat = 0
  private lastSchemaCheck = 0
  private lastTrim = 0
  private lastCopy = Number.NEGATIVE_INFINITY
  private healthySince: number | null = null
  private lastError: string | null = null
  private work: Promise<unknown> = Promise.resolve()
  /** While true, callers wait: a write accepted now could miss the last push. */
  handingBack = false
  private reporting: Promise<StandbyMode> | null = null

  constructor(
    client: PrimaryClient,
    private readonly store: StandbyStore,
    private readonly timings: StandbyTimings = DEFAULT_TIMINGS,
    private readonly now: () => number = Date.now,
    private readonly log: (event: string, detail?: Record<string, unknown>) => void = (
      event,
      detail
    ) => console.log(JSON.stringify({ event: `topo_standby_${event}`, ...detail }))
  ) {
    this.primary = new PrimaryConnection(client, () => {
      this.healthySince = null
      if (this.store.state().failingSince === null) {
        this.store.setState({ failingSince: this.now() })
      }
    })
  }

  status() {
    const { mode, syncedAt, failingSince } = this.store.state()
    const lagMs = syncedAt === 0 ? null : this.now() - syncedAt
    return {
      mode,
      ready: syncedAt > 0,
      lagMs: mode === 'primary' ? lagMs : null,
      primaryFailingSince: failingSince,
      lastError: this.lastError
    }
  }

  mode(): StandbyMode {
    return this.store.state().mode
  }

  /** Runs a caller's batch on this copy; synchronous, so a handover never lands inside one. */
  execute(statements: readonly SqlStatement[]): SqlResult[] {
    const { mode } = this.store.state()
    if (mode !== 'standby' || this.handingBack) {
      throw new WrongModeError(mode)
    }
    return this.store.batch(statements)
  }

  /** One round of copying, or of watching for Turso to come back. Rounds never overlap. */
  tick(): Promise<void> {
    return this.exclusive(async () => {
      try {
        await (this.mode() === 'primary' ? this.follow() : this.awaitRecovery())
        this.lastError = null
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (this.lastError !== message) {
          this.log('round_failed', { error: message })
        }
        this.lastError = message
      }
    })
  }

  /** A caller could not use Turso: confirm it from here and, if so, take over. */
  reportFailure(): Promise<StandbyMode> {
    this.reporting ??= this.confirmOutage().finally(() => {
      this.reporting = null
    })
    return this.reporting
  }

  /** A drill: serve from this copy now, until released. */
  pin(pinned: boolean): StandbyMode {
    const { mode, syncedAt } = this.store.state()
    if (pinned && mode === 'primary') {
      if (syncedAt === 0) {
        throw new Error('no copy to serve yet')
      }
      this.takeOver()
    }
    this.store.setState({ pinned })
    this.log('pinned', { pinned })
    return this.mode()
  }

  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const result = this.work.then(run)
    this.work = result.catch(() => undefined)
    return result
  }

  private async confirmOutage(): Promise<StandbyMode> {
    for (let probe = 0; probe < 2; probe++) {
      if (this.mode() === 'standby' || (await this.probe())) {
        return this.mode()
      }
      await new Promise((resolve) => setTimeout(resolve, this.timings.confirmProbeMs))
    }
    this.promote()
    return this.mode()
  }

  private promote(): void {
    const { mode, syncedAt, failingSince } = this.store.state()
    if (mode === 'standby' || failingSince === null) {
      return
    }
    if (syncedAt === 0 || failingSince - syncedAt > this.timings.maxStaleMs) {
      this.log('promotion_refused', { syncedAt, failingSince })
      return
    }
    this.takeOver()
    this.log('promoted', { staleMs: failingSince - syncedAt })
  }

  private takeOver(): void {
    this.store.batch(
      [
        { sql: 'DELETE FROM replication_changes', args: [] },
        { sql: 'UPDATE sqlite_sequence SET seq = seq + ?', args: [SEQUENCE_GAP] }
      ],
      { mode: 'standby', pushCursor: 0 }
    )
    this.healthySince = null
  }

  private async probe(): Promise<boolean> {
    const answered = await this.primary.probe(this.now(), this.timings.probeTimeoutMs)
    // Only a probe clears this: plain reads still work while Turso blocks writes.
    if (answered && this.store.state().failingSince !== null) {
      this.store.setState({ failingSince: null })
    }
    return answered
  }

  private async follow(): Promise<void> {
    const at = this.now()
    if (this.tables.size === 0 || at - this.lastSchemaCheck >= this.timings.schemaCheckMs) {
      await this.matchSchema()
      this.lastSchemaCheck = at
    }
    const failing = this.store.state().failingSince !== null
    if (failing || at - this.lastHeartbeat >= this.timings.heartbeatMs) {
      if (!(await this.probe())) {
        throw new Error('primary did not answer the heartbeat')
      }
      this.lastHeartbeat = at
    }
    const { pullCursor } = this.store.state()
    try {
      const set = await readChangeSet(this.primary.snapshot, this.tables, pullCursor)
      // A report may have promoted this copy while the answer travelled.
      if (this.mode() !== 'primary') {
        return
      }
      const caughtUp = set.changes.length < CHANGES_PER_ROUND
      this.store.replay(set.changes.length > 0 ? applyStatements(set, this.tables) : [], {
        pullCursor: set.cursor,
        ...(caughtUp ? { syncedAt: at } : {})
      })
      if (set.changes.some((change) => change.table === MIGRATIONS_TABLE)) {
        this.lastSchemaCheck = 0
      }
    } catch (error) {
      if (error instanceof PrimaryUnavailableError) {
        throw error
      }
      // A schema this copy lacks, or a copy that drifted: take a fresh one.
      this.log('replay_failed', { error: error instanceof Error ? error.message : 'unknown' })
      await this.copyEverything()
    }
    if (at - this.lastTrim >= TRIM_EVERY_MS) {
      await this.primary.query('DELETE FROM replication_changes WHERE seq <= ?', [
        this.store.state().pullCursor
      ])
      this.lastTrim = at
    }
  }

  private async matchSchema(): Promise<void> {
    const { tables, digest } = await this.primary.schema()
    if (digest !== this.store.state().schema) {
      await this.copyEverything()
      return
    }
    if (this.tables.size === 0) {
      await this.primary.capture(tables)
    }
    this.tables = new Map(tables.map((table) => [table.name, table]))
  }

  private async copyEverything(): Promise<void> {
    if (this.now() - this.lastCopy < COPY_RETRY_MS) {
      throw new Error('waiting before copying everything again')
    }
    this.lastCopy = this.now()
    const copy = await copyPrimary(this.primary, this.store, this.now)
    if (this.mode() !== 'primary') {
      copy.store.close()
      throw new Error('took over while copying')
    }
    this.store.replaceWith(copy.store)
    this.tables = copy.tables
    this.log('copied', { tables: copy.tables.size, rows: copy.rows })
  }

  private async awaitRecovery(): Promise<void> {
    const at = this.now()
    if (this.healthySince !== null && at - this.lastHeartbeat < this.timings.heartbeatMs) {
      return
    }
    this.lastHeartbeat = at
    if (!(await this.probe())) {
      return
    }
    this.healthySince ??= at
    if (
      !this.store.state().pinned &&
      at - this.healthySince >= this.timings.healthyBeforeReturnMs
    ) {
      await this.returnToPrimary()
    }
  }

  /** Brings Turso up to date while still serving, then hands back in one short pause. */
  private async returnToPrimary(): Promise<void> {
    const { tables, digest } = await this.primary.schema()
    if (digest !== this.store.state().schema) {
      throw new Error('primary schema changed during the outage; not handing back')
    }
    this.tables = new Map(tables.map((table) => [table.name, table]))
    const changes = new ChangeReturn(this.primary, this.store, this.tables)
    const stragglers = await changes.mergeStragglers()
    await changes.push(CHANGES_PER_ROUND)
    this.handingBack = true
    try {
      await changes.push(1)
      this.store.batch([{ sql: 'DELETE FROM replication_changes', args: [] }], {
        mode: 'primary',
        syncedAt: this.now(),
        pushCursor: 0
      })
    } finally {
      this.handingBack = false
    }
    this.log('returned_to_primary', stragglers)
  }
}
