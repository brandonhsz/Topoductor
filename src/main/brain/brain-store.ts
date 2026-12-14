// One host's copy of the second brain. Every change is an op appended to `ops` and then applied to
// the `pages` view, last writer wins by (hlc, host). Only Topo's process on the host writes here.
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import SyncDatabase from '../sqlite/sync-database'
import { hardenSqliteDatabaseFiles } from '../sqlite/harden-database-files'
import { migrateSqliteSchema } from '../sqlite/sqlite-schema-write-floor'
import { slugifyForWorkspaceName } from '../../shared/workspace/naming/workspace-name'
import { BOT_MEMORY_INDEX_LINE_CAP } from '../../shared/bot-memory-lines'
import {
  BrainError,
  type BrainAuthor,
  type BrainIndex,
  type BrainPage,
  type BrainPageSummary,
  type BrainProposal,
  type BrainIngestResult,
  type BrainScope,
  type BrainSearchHit,
  type BrainSearchMiss,
  type BrainSyncBatch,
  type BrainSyncOp
} from '../../shared/brain/brain-types'
import { BRAIN_MIGRATIONS } from './brain-schema'
import { indexOf, list, proposalOf, text, type PutPayload } from './brain-rows'
import { BrainOpLog } from './brain-op-log'
import { BrainMarkdownExport } from './brain-markdown-export'
import { allPages, listPages, livePage, readPage, searchPages } from './brain-page-queries'

export type BrainProposalInput = {
  pageId?: string
  scope: BrainScope
  title: string
  body: string
  tags?: string[]
  sources?: string[]
  reason?: string
  proposedBy: BrainAuthor
}

export type BrainStoreOptions = {
  hostId?: string
  now?: () => number
  /** Keeps a read-only markdown copy of every page here. */
  exportDir?: string
}

const DEFAULT_SEARCH_LIMIT = 10
const SEARCH_MISS_KEEP = 500
const LIBRARIAN_RUN_KEY = 'librarian_last_run'

export class BrainStore {
  private readonly log: BrainOpLog
  private readonly exporter: BrainMarkdownExport | null

  private constructor(
    private readonly db: SyncDatabase,
    readonly hostId: string,
    private readonly now: () => number,
    exportDir: string | undefined
  ) {
    this.exporter = exportDir ? new BrainMarkdownExport(exportDir) : null
    this.log = new BrainOpLog(db, hostId, now, (before, pageId) =>
      this.exporter?.update(before, livePage(db, pageId))
    )
    this.exporter?.rebuild(allPages(db))
  }

  static open(path: string, options: BrainStoreOptions = {}): BrainStore {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true })
    }
    const db = new SyncDatabase(path)
    db.pragma('journal_mode = WAL')
    db.pragma('busy_timeout = 5000')
    if (migrateSqliteSchema(db, BRAIN_MIGRATIONS) === 'read-only') {
      db.close()
      throw new BrainError('brain_unavailable', 'a newer Topo wrote this brain')
    }
    hardenSqliteDatabaseFiles(path)
    const stored = db.prepare("SELECT value FROM meta WHERE key = 'host_id'").get()
    const hostId = stored ? text(stored, 'value') : (options.hostId ?? randomUUID())
    if (!stored) {
      db.prepare("INSERT INTO meta (key, value) VALUES ('host_id', ?)").run(hostId)
    }
    return new BrainStore(db, hostId, options.now ?? Date.now, options.exportDir)
  }

  dispose(): void {
    this.db.close()
  }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK')
      }
      throw error
    }
  }

  private uniqueSlug(scope: BrainScope, title: string, exceptId?: string): string {
    const base = slugifyForWorkspaceName(title) || 'page'
    const taken = new Set(
      this.db
        .prepare('SELECT slug FROM pages WHERE scope = ? AND deleted = 0 AND id != ?')
        .all(scope, exceptId ?? '')
        .map((row) => text(row, 'slug'))
    )
    let slug = base
    for (let n = 2; taken.has(slug); n++) {
      slug = `${base}-${n}`
    }
    return slug
  }

  getPage(pageId: string): BrainPage | null {
    return livePage(this.db, pageId)
  }

  /** Every page on this host, for the owner's own view: by scope, then title. */
  pages(): BrainPage[] {
    return allPages(this.db)
  }

  /** By id, or by slug within `scopes`, the narrowest scope first. */
  read(ref: string, scopes: readonly BrainScope[]): BrainPage | null {
    return readPage(this.db, ref, scopes)
  }

  list(scopes: readonly BrainScope[]): BrainPageSummary[] {
    return listPages(this.db, scopes)
  }

  /** A search that finds nothing is logged: phase 4 only starts if real searches miss. */
  search(
    query: string,
    scopes: readonly BrainScope[],
    limit = DEFAULT_SEARCH_LIMIT
  ): BrainSearchHit[] {
    const hits = searchPages(this.db, query, scopes, limit)
    if (hits.length === 0 && query.trim()) {
      this.db
        .prepare('INSERT INTO search_misses (query, scopes, at) VALUES (?, ?, ?)')
        .run(query.trim(), JSON.stringify(scopes), this.now())
      this.db
        .prepare(
          `DELETE FROM search_misses WHERE rowid NOT IN
             (SELECT rowid FROM search_misses ORDER BY at DESC LIMIT ${SEARCH_MISS_KEEP})`
        )
        .run()
    }
    return hits
  }

  searchMisses(limit = 50): BrainSearchMiss[] {
    return this.db
      .prepare('SELECT * FROM search_misses ORDER BY at DESC LIMIT ?')
      .all(limit)
      .map((row) => ({
        query: text(row, 'query'),
        scopes: list(row, 'scopes'),
        at: Number(row.at)
      }))
  }

  /** What an agent loads at start: one line per page, widest scope first, capped. */
  index(scopes: readonly BrainScope[], cap = BOT_MEMORY_INDEX_LINE_CAP): BrainIndex {
    return indexOf(this.list(scopes), cap)
  }

  propose(input: BrainProposalInput): BrainProposal {
    const id = randomUUID()
    const createdAt = this.now()
    this.db
      .prepare(
        `INSERT INTO inbox (id, page_id, scope, title, body, tags, sources, reason, proposed_by,
           status, created_at, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL)`
      )
      .run(
        id,
        input.pageId ?? null,
        input.scope,
        input.title,
        input.body,
        JSON.stringify(input.tags ?? []),
        JSON.stringify(input.sources ?? []),
        input.reason ?? '',
        input.proposedBy,
        createdAt
      )
    return this.proposal(id)!
  }

  proposal(id: string): BrainProposal | null {
    const row = this.db.prepare('SELECT * FROM inbox WHERE id = ?').get(id)
    return row ? proposalOf(row) : null
  }

  inbox(): BrainProposal[] {
    return this.db
      .prepare("SELECT * FROM inbox WHERE status = 'pending' ORDER BY created_at")
      .all()
      .map(proposalOf)
  }

  /** Approving writes the page; a proposal for a page deleted since becomes a new page. */
  decide(proposalId: string, decision: 'approve' | 'reject'): BrainPage | null {
    return this.transaction(() => {
      const proposal = this.proposal(proposalId)
      if (!proposal) {
        throw new BrainError('brain_proposal_not_found', proposalId)
      }
      if (proposal.status !== 'pending') {
        throw new BrainError('brain_proposal_decided', `${proposalId} is ${proposal.status}`)
      }
      const now = this.now()
      this.db
        .prepare('UPDATE inbox SET status = ?, decided_at = ? WHERE id = ?')
        .run(decision === 'approve' ? 'approved' : 'rejected', now, proposalId)
      if (decision === 'reject') {
        return null
      }
      const existing = proposal.pageId ? this.getPage(proposal.pageId) : null
      const pageId = existing?.id ?? randomUUID()
      const payload: PutPayload = {
        scope: proposal.scope,
        slug:
          existing && existing.scope === proposal.scope
            ? existing.slug
            : this.uniqueSlug(proposal.scope, proposal.title, existing?.id),
        title: proposal.title,
        body: proposal.body,
        tags: proposal.tags,
        sources: [...new Set([...(existing?.sources ?? []), ...proposal.sources])],
        localOnly: existing?.localOnly ?? false,
        verifiedAt: now,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now
      }
      this.log.append(pageId, 'put', payload, existing?.rev ?? null, 'person')
      return this.getPage(pageId)
    })
  }

  verify(pageId: string, author: BrainAuthor): BrainPage {
    return this.transaction(() => {
      const page = this.getPage(pageId)
      if (!page) {
        throw new BrainError('brain_page_not_found', pageId)
      }
      const now = this.now()
      const { id: _id, rev, ...rest } = page
      this.log.append(pageId, 'put', { ...rest, verifiedAt: now, updatedAt: now }, rev, author)
      return this.getPage(pageId)!
    })
  }

  forget(pageId: string, author: BrainAuthor): void {
    this.transaction(() => {
      const page = this.getPage(pageId)
      if (!page) {
        throw new BrainError('brain_page_not_found', pageId)
      }
      this.log.append(pageId, 'delete', null, page.rev, author)
    })
  }

  /** Undoes a forget: the page comes back with its last content. */
  restore(pageId: string, author: BrainAuthor): BrainPage {
    return this.transaction(() => {
      const live = this.getPage(pageId)
      if (live) {
        return live
      }
      const last = this.log.lastPut(pageId)
      if (!last) {
        throw new BrainError('brain_page_not_found', pageId)
      }
      const slug = this.uniqueSlug(last.scope, last.title, pageId)
      this.log.append(pageId, 'put', { ...last, slug, updatedAt: this.now() }, null, author)
      return this.getPage(pageId)!
    })
  }

  syncVector(): Record<string, number> {
    return this.log.vector()
  }

  /** Ops the holder of `vector` lacks, plus this host's own vector so the caller can answer back. */
  syncPull(vector: Record<string, number>, limit?: number): BrainSyncBatch {
    return { hostId: this.hostId, vector: this.log.vector(), ...this.log.since(vector, limit) }
  }

  /** Applies another host's ops; a concurrent edit keeps the losing version in the inbox. */
  syncPush(ops: readonly BrainSyncOp[]): BrainIngestResult {
    return this.transaction(() => {
      const { applied, conflicts } = this.log.ingest(ops)
      for (const conflict of conflicts) {
        this.propose({
          pageId: conflict.pageId,
          scope: conflict.loser.scope,
          title: conflict.loser.title,
          body: conflict.loser.body,
          tags: conflict.loser.tags,
          sources: conflict.loser.sources,
          reason: `sync conflict: another host (${conflict.winnerHostId}) edited this page at the same time; approve to keep this version`,
          proposedBy: 'agent'
        })
      }
      return { applied, conflicts: conflicts.length }
    })
  }

  librarianLastRun(): number | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(LIBRARIAN_RUN_KEY)
    return row ? Number(text(row, 'value')) : null
  }

  markLibrarianRun(at: number): void {
    this.db
      .prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(LIBRARIAN_RUN_KEY, String(at))
  }
}
