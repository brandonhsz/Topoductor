// One host's copy of the second brain. Every change is an op appended to `ops` and then applied to
// the `pages` view, last writer wins by (hlc, host). Only Topo's process on the host writes here.
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import SyncDatabase from '../sqlite/sync-database'
import { hardenSqliteDatabaseFiles } from '../sqlite/harden-database-files'
import { migrateSqliteSchema } from '../sqlite/sqlite-schema-write-floor'
import {
  orExpression,
  planSessionSearchQuery
} from '../ai-vault-search/query/session-search-query-planner'
import { slugifyForWorkspaceName } from '../../shared/workspace/naming/workspace-name'
import { BOT_MEMORY_INDEX_LINE_CAP } from '../../shared/bot-memory-lines'
import {
  BrainError,
  type BrainAuthor,
  type BrainIndex,
  type BrainPage,
  type BrainPageSummary,
  type BrainProposal,
  type BrainScope,
  type BrainSearchHit
} from '../../shared/brain/brain-types'
import { BRAIN_MIGRATIONS } from './brain-schema'
import { applyBrainOp } from './brain-op-apply'
import {
  indexOf,
  num,
  pageOf,
  placeholders,
  proposalOf,
  summaryOf,
  text,
  type PutPayload
} from './brain-rows'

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

export type BrainStoreOptions = { hostId?: string; now?: () => number }

const DEFAULT_SEARCH_LIMIT = 10
export class BrainStore {
  private constructor(
    private readonly db: SyncDatabase,
    readonly hostId: string,
    private readonly now: () => number
  ) {}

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
    return new BrainStore(db, hostId, options.now ?? Date.now)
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

  /** Hybrid logical clock: wall time, but never behind an op this host already holds. */
  private nextHlc(): number {
    const last = num(
      this.db.prepare('SELECT COALESCE(MAX(hlc), 0) AS hlc FROM ops').get() ?? {},
      'hlc'
    )
    return Math.max(this.now(), last + 1)
  }

  private append(
    pageId: string,
    kind: 'put' | 'delete',
    payload: PutPayload | null,
    baseRev: string | null,
    author: BrainAuthor
  ): void {
    const seq =
      num(
        this.db
          .prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM ops WHERE host_id = ?')
          .get(this.hostId) ?? {},
        'seq'
      ) + 1
    const hlc = this.nextHlc()
    this.db
      .prepare(
        `INSERT INTO ops (host_id, seq, hlc, page_id, kind, base_rev, payload, author)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        this.hostId,
        seq,
        hlc,
        pageId,
        kind,
        baseRev,
        payload ? JSON.stringify(payload) : null,
        author
      )
    applyBrainOp(this.db, pageId, kind, payload, hlc, this.hostId)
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
    const row = this.db.prepare('SELECT * FROM pages WHERE id = ? AND deleted = 0').get(pageId)
    return row ? pageOf(row) : null
  }

  /** Every page on this host, for the owner's own view: by scope, then title. */
  pages(): BrainPage[] {
    return this.db
      .prepare('SELECT * FROM pages WHERE deleted = 0 ORDER BY scope, title COLLATE NOCASE')
      .all()
      .map(pageOf)
  }

  /** By id, or by slug within `scopes`, the narrowest scope first. */
  read(ref: string, scopes: readonly BrainScope[]): BrainPage | null {
    const byId = this.getPage(ref)
    if (byId) {
      return scopes.includes(byId.scope) ? byId : null
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM pages WHERE slug = ? AND deleted = 0 AND scope IN (${placeholders(scopes.length)})`
      )
      .all(ref, ...scopes)
      .map(pageOf)
    return rows.sort((a, b) => scopes.indexOf(b.scope) - scopes.indexOf(a.scope))[0] ?? null
  }

  list(scopes: readonly BrainScope[]): BrainPageSummary[] {
    if (scopes.length === 0) {
      return []
    }
    return this.db
      .prepare(
        `SELECT * FROM pages WHERE deleted = 0 AND scope IN (${placeholders(scopes.length)})
         ORDER BY title COLLATE NOCASE`
      )
      .all(...scopes)
      .map((row) => summaryOf(pageOf(row)))
      .sort((a, b) => scopes.indexOf(a.scope) - scopes.indexOf(b.scope))
  }

  search(
    query: string,
    scopes: readonly BrainScope[],
    limit = DEFAULT_SEARCH_LIMIT
  ): BrainSearchHit[] {
    const terms = planSessionSearchQuery(query).terms
    if (terms.length === 0 || scopes.length === 0) {
      return []
    }
    return this.db
      .prepare(
        `SELECT p.*, snippet(pages_fts, -1, '[', ']', '…', 16) AS snippet
         FROM pages_fts JOIN pages p ON p.id = pages_fts.page_id
         WHERE pages_fts MATCH ? AND p.deleted = 0 AND p.scope IN (${placeholders(scopes.length)})
         ORDER BY bm25(pages_fts) LIMIT ?`
      )
      .all(orExpression(terms), ...scopes, limit)
      .map((row) => ({ ...summaryOf(pageOf(row)), snippet: text(row, 'snippet') }))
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
      this.append(pageId, 'put', payload, existing?.rev ?? null, 'person')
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
      this.append(pageId, 'put', { ...rest, verifiedAt: now, updatedAt: now }, rev, author)
      return this.getPage(pageId)!
    })
  }

  forget(pageId: string, author: BrainAuthor): void {
    this.transaction(() => {
      const page = this.getPage(pageId)
      if (!page) {
        throw new BrainError('brain_page_not_found', pageId)
      }
      this.append(pageId, 'delete', null, page.rev, author)
    })
  }
}
