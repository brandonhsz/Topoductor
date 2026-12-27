// A toast in every window when a bot's own chat starts a worker, and optionally when it finishes;
// a native banner too while no Topo window has focus. Read after the writes that fired it, once per
// Dispatch and kind; a Dispatch older than a moment (read again after a restart) says nothing.
import type { Bot } from '../../shared/bot-types'
import type { OrchestrationSessionWorker } from '../../shared/orchestration-session-workers'
import {
  botWorkerNoticeAllowed,
  type BotWorkerNotice,
  type BotWorkerNoticeKind
} from '../../shared/bots/bot-worker-notice'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { DispatchRowChange } from '../runtime/orchestration/db/worker-status-notice'

/** How recent a start or finish must be to be news. */
export const BOT_WORKER_NOTICE_FRESH_MS = 2 * 60_000
const SEEN_MAX = 2000

export type BotWorkerNoticesDeps = {
  db: () => OrchestrationDb | null
  bots: () => readonly Bot[]
  /** The bot whose own chat started this Dispatch, else null. */
  starterBotId: (dispatchId: string) => string | null
  itemOf: (dispatchId: string) => Promise<BotWorkerNotice['item']>
  readWorkers: (dispatchIds: readonly string[]) => Promise<OrchestrationSessionWorker[]>
  emit: (notice: BotWorkerNotice) => void
  now?: () => number
  warn: (error: unknown) => void
}

type Candidate = { dispatchId: string; kind: BotWorkerNoticeKind; bot: Bot }

export class BotWorkerNotices {
  private pending = new Set<string>()
  private queued = false
  private readonly seen = new Set<string>()

  constructor(private readonly deps: BotWorkerNoticesDeps) {}

  dispatchChanged(dispatchId: string | null, change: DispatchRowChange): void {
    if (dispatchId === null || change === 'deleted' || change === 'progress') {
      return
    }
    this.pending.add(dispatchId)
    if (!this.queued) {
      this.queued = true
      queueMicrotask(() => void this.flush().catch(this.deps.warn))
    }
  }

  private async flush(): Promise<void> {
    this.queued = false
    const ids = [...this.pending]
    this.pending = new Set()
    const candidates = this.candidates(ids)
    if (candidates.length === 0) {
      return
    }
    const workers = await this.deps.readWorkers([...new Set(candidates.map((c) => c.dispatchId))])
    const byId = new Map(workers.map((worker) => [worker.dispatchId, worker]))
    const now = (this.deps.now ?? Date.now)()
    for (const { dispatchId, kind, bot } of candidates) {
      const worker = byId.get(dispatchId)
      const at = kind === 'started' ? worker?.startedAt : worker?.settledAt
      if (!worker || at == null || now - at > BOT_WORKER_NOTICE_FRESH_MS) {
        continue
      }
      this.deps.emit({
        kind,
        botId: bot.id,
        botName: bot.name,
        item: await this.deps.itemOf(dispatchId),
        worker
      })
    }
  }

  private candidates(ids: readonly string[]): Candidate[] {
    const db = this.deps.db()
    if (!db) {
      return []
    }
    const out: Candidate[] = []
    for (const dispatchId of ids) {
      const row = db.dispatches.getDispatchContextById(dispatchId)
      const kind = row ? noticeKindOf(row) : null
      if (!row || !kind || !this.markSeen(`${kind}:${dispatchId}`)) {
        continue
      }
      // A retry or follow-up continues work already announced.
      if (kind === 'started' && (row.retry_of_dispatch_id || row.follow_up_of_dispatch_id)) {
        continue
      }
      const botId = this.deps.starterBotId(dispatchId)
      const bot = botId ? this.deps.bots().find((candidate) => candidate.id === botId) : undefined
      if (bot && botWorkerNoticeAllowed(bot.notifications, kind)) {
        out.push({ dispatchId, kind, bot })
      }
    }
    return out
  }

  private markSeen(key: string): boolean {
    if (this.seen.has(key)) {
      return false
    }
    if (this.seen.size >= SEEN_MAX) {
      const oldest = this.seen.values().next().value
      if (oldest !== undefined) {
        this.seen.delete(oldest)
      }
    }
    this.seen.add(key)
    return true
  }
}

function noticeKindOf(row: { status: string }): BotWorkerNoticeKind | null {
  if (row.status === 'dispatched') {
    return 'started'
  }
  return row.status === 'completed' || row.status === 'failed' ? 'finished' : null
}
