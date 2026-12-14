// Read-only queries over the materialized `pages` view.
import type SyncDatabase from '../sqlite/sync-database'
import {
  orExpression,
  planSessionSearchQuery
} from '../ai-vault-search/query/session-search-query-planner'
import type {
  BrainPage,
  BrainPageSummary,
  BrainScope,
  BrainSearchHit
} from '../../shared/brain/brain-types'
import { pageOf, placeholders, summaryOf, text } from './brain-rows'

export function livePage(db: SyncDatabase, pageId: string): BrainPage | null {
  const row = db.prepare('SELECT * FROM pages WHERE id = ? AND deleted = 0').get(pageId)
  return row ? pageOf(row) : null
}

export function allPages(db: SyncDatabase): BrainPage[] {
  return db
    .prepare('SELECT * FROM pages WHERE deleted = 0 ORDER BY scope, title COLLATE NOCASE')
    .all()
    .map(pageOf)
}

export function readPage(
  db: SyncDatabase,
  ref: string,
  scopes: readonly BrainScope[]
): BrainPage | null {
  const byId = livePage(db, ref)
  if (byId) {
    return scopes.includes(byId.scope) ? byId : null
  }
  if (scopes.length === 0) {
    return null
  }
  const rows = db
    .prepare(
      `SELECT * FROM pages WHERE slug = ? AND deleted = 0 AND scope IN (${placeholders(scopes.length)})`
    )
    .all(ref, ...scopes)
    .map(pageOf)
  return rows.sort((a, b) => scopes.indexOf(b.scope) - scopes.indexOf(a.scope))[0] ?? null
}

export function listPages(db: SyncDatabase, scopes: readonly BrainScope[]): BrainPageSummary[] {
  if (scopes.length === 0) {
    return []
  }
  return db
    .prepare(
      `SELECT * FROM pages WHERE deleted = 0 AND scope IN (${placeholders(scopes.length)})
       ORDER BY title COLLATE NOCASE`
    )
    .all(...scopes)
    .map((row) => summaryOf(pageOf(row)))
    .sort((a, b) => scopes.indexOf(a.scope) - scopes.indexOf(b.scope))
}

export function searchPages(
  db: SyncDatabase,
  query: string,
  scopes: readonly BrainScope[],
  limit: number
): BrainSearchHit[] {
  const terms = planSessionSearchQuery(query).terms
  if (terms.length === 0 || scopes.length === 0) {
    return []
  }
  return db
    .prepare(
      `SELECT p.*, snippet(pages_fts, -1, '[', ']', '…', 16) AS snippet
       FROM pages_fts JOIN pages p ON p.id = pages_fts.page_id
       WHERE pages_fts MATCH ? AND p.deleted = 0 AND p.scope IN (${placeholders(scopes.length)})
       ORDER BY bm25(pages_fts) LIMIT ?`
    )
    .all(orExpression(terms), ...scopes, limit)
    .map((row) => ({ ...summaryOf(pageOf(row)), snippet: text(row, 'snippet') }))
}
