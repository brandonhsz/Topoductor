// The append-only op log behind the brain: this host's own writes, and ops other hosts sent. Each
// op lands in `pages` through `applyBrainOp`, so every host converges on the same view.
import type SyncDatabase from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import type {
  BrainAuthor,
  BrainPage,
  BrainSyncOp,
  BrainVersionVector
} from '../../shared/brain/brain-types'
import { applyBrainOp } from './brain-op-apply'
import { num, pageOf, revOf, text, type PutPayload } from './brain-rows'

/** Two hosts edited the same revision; the version LWW dropped, so the owner can merge it back. */
export type BrainConflict = { pageId: string; loser: PutPayload; winnerHostId: string }

const SYNC_BATCH_LIMIT = 500

// Pages written with `localOnly`, and `workspace:` pages (a workspace id means nothing elsewhere),
// never leave this host; deletes follow the page they remove.
const SHAREABLE = `(
  (o.kind = 'put' AND COALESCE(json_extract(o.payload, '$.localOnly'), 0) = 0
     AND json_extract(o.payload, '$.scope') NOT LIKE 'workspace:%')
  OR (o.kind = 'delete' AND NOT EXISTS (
     SELECT 1 FROM pages p WHERE p.id = o.page_id AND (p.local_only = 1 OR p.scope LIKE 'workspace:%')))
)`

export class BrainOpLog {
  constructor(
    private readonly db: SyncDatabase,
    readonly hostId: string,
    private readonly now: () => number,
    private readonly changed: (before: BrainPage | null, pageId: string) => void
  ) {}

  /** Hybrid logical clock: wall time, but never behind an op this host already holds. */
  private nextHlc(): number {
    const row = this.db.prepare('SELECT COALESCE(MAX(hlc), 0) AS hlc FROM ops').get() ?? {}
    return Math.max(this.now(), num(row, 'hlc') + 1)
  }

  private current(pageId: string): BrainPage | null {
    const row = this.db.prepare('SELECT * FROM pages WHERE id = ? AND deleted = 0').get(pageId)
    return row ? pageOf(row) : null
  }

  private insert(op: BrainSyncOp): boolean {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO ops (host_id, seq, hlc, page_id, kind, base_rev, payload, author)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        op.hostId,
        op.seq,
        op.hlc,
        op.pageId,
        op.kind,
        op.baseRev,
        op.payload ? JSON.stringify(op.payload) : null,
        op.author
      )
    if (Number(result.changes) === 0) {
      return false
    }
    const before = this.current(op.pageId)
    applyBrainOp(this.db, op.pageId, op.kind, op.payload, op.hlc, op.hostId)
    this.changed(before, op.pageId)
    return true
  }

  append(
    pageId: string,
    kind: 'put' | 'delete',
    payload: PutPayload | null,
    baseRev: string | null,
    author: BrainAuthor
  ): void {
    const last = this.db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM ops WHERE host_id = ?')
      .get(this.hostId)
    const seq = num(last ?? {}, 'seq') + 1
    this.insert({
      hostId: this.hostId,
      seq,
      hlc: this.nextHlc(),
      pageId,
      kind,
      baseRev,
      payload,
      author
    })
  }

  /** The page's most recent content, even after it was forgotten. */
  lastPut(pageId: string): PutPayload | null {
    const row = this.db
      .prepare(
        `SELECT payload FROM ops WHERE page_id = ? AND kind = 'put'
         ORDER BY hlc DESC, host_id DESC LIMIT 1`
      )
      .get(pageId)
    return row ? payloadOf(row) : null
  }

  vector(): BrainVersionVector {
    const rows = this.db.prepare('SELECT host_id, MAX(seq) AS seq FROM ops GROUP BY host_id').all()
    return Object.fromEntries(rows.map((row) => [text(row, 'host_id'), num(row, 'seq')]))
  }

  /** Shareable ops the holder of `vector` lacks, oldest first per host. */
  since(
    vector: BrainVersionVector,
    limit = SYNC_BATCH_LIMIT
  ): { ops: BrainSyncOp[]; more: boolean } {
    const known = Object.entries(vector)
    const unseen = known.length
      ? `NOT EXISTS (SELECT 1 FROM json_each(?) k WHERE k.key = o.host_id AND o.seq <= k.value)`
      : '1 = 1'
    const rows = this.db
      .prepare(
        `SELECT o.* FROM ops o WHERE ${unseen} AND ${SHAREABLE} ORDER BY o.hlc, o.host_id, o.seq LIMIT ?`
      )
      .all(...(known.length ? [JSON.stringify(vector)] : []), limit + 1)
    return { ops: rows.slice(0, limit).map(syncOpOf), more: rows.length > limit }
  }

  /** Applies ops from another host; ones already held are skipped, so a resent batch is harmless. */
  ingest(ops: readonly BrainSyncOp[]): { applied: number; conflicts: BrainConflict[] } {
    let applied = 0
    const conflicts: BrainConflict[] = []
    for (const op of [...ops].sort((a, b) => a.hlc - b.hlc || a.hostId.localeCompare(b.hostId))) {
      const before = this.current(op.pageId)
      const conflict =
        op.kind === 'put' &&
        op.payload &&
        before &&
        before.rev !== op.baseRev &&
        before.rev !== revOf(op.payload)
      if (!this.insert(op)) {
        continue
      }
      applied++
      if (conflict && before && op.payload) {
        const after = this.current(op.pageId)
        const incomingWon = after?.rev === revOf(op.payload)
        const { id: _id, rev: _rev, ...prior } = before
        conflicts.push({
          pageId: op.pageId,
          loser: incomingWon ? prior : op.payload,
          winnerHostId: incomingWon ? op.hostId : this.hostId
        })
      }
    }
    return { applied, conflicts }
  }
}

function payloadOf(row: SqliteRow): PutPayload | null {
  const raw = text(row, 'payload')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only BrainOpLog writes this column, from a PutPayload.
  return raw ? (JSON.parse(raw) as PutPayload) : null
}

function syncOpOf(row: SqliteRow): BrainSyncOp {
  return {
    hostId: text(row, 'host_id'),
    seq: num(row, 'seq'),
    hlc: num(row, 'hlc'),
    pageId: text(row, 'page_id'),
    kind: text(row, 'kind') === 'delete' ? 'delete' : 'put',
    baseRev: row.base_rev === null ? null : text(row, 'base_rev'),
    payload: payloadOf(row),
    author: text(row, 'author') === 'person' ? 'person' : 'agent'
  }
}
