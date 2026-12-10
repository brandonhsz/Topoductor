import type SyncDatabase from '../sqlite/sync-database'
import { num, revOf, text, type PutPayload } from './brain-rows'

/** Materializes one op unless the page already holds a later one. */
export function applyBrainOp(
  db: SyncDatabase,
  pageId: string,
  kind: 'put' | 'delete',
  payload: PutPayload | null,
  hlc: number,
  hostId: string
): void {
  const current = db.prepare('SELECT hlc, host_id FROM pages WHERE id = ?').get(pageId)
  if (
    current &&
    (num(current, 'hlc') > hlc ||
      (num(current, 'hlc') === hlc && text(current, 'host_id') > hostId))
  ) {
    return
  }
  db.prepare('DELETE FROM pages_fts WHERE page_id = ?').run(pageId)
  if (kind === 'delete' || !payload) {
    db.prepare(
      `INSERT INTO pages (id, scope, slug, title, body, tags, sources, local_only, verified_at,
           rev, created_at, updated_at, hlc, host_id, deleted)
         VALUES (?, '', '', '', '', '[]', '[]', 0, NULL, '', 0, 0, ?, ?, 1)
         ON CONFLICT(id) DO UPDATE SET hlc = excluded.hlc, host_id = excluded.host_id,
           deleted = 1, body = '', title = ''`
    ).run(pageId, hlc, hostId)
    return
  }
  const rev = revOf(payload)
  db.prepare(
    `INSERT INTO pages (id, scope, slug, title, body, tags, sources, local_only, verified_at,
         rev, created_at, updated_at, hlc, host_id, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(id) DO UPDATE SET scope = excluded.scope, slug = excluded.slug,
         title = excluded.title, body = excluded.body, tags = excluded.tags,
         sources = excluded.sources, local_only = excluded.local_only,
         verified_at = excluded.verified_at, rev = excluded.rev, created_at = excluded.created_at,
         updated_at = excluded.updated_at, hlc = excluded.hlc, host_id = excluded.host_id,
         deleted = 0`
  ).run(
    pageId,
    payload.scope,
    payload.slug,
    payload.title,
    payload.body,
    JSON.stringify(payload.tags),
    JSON.stringify(payload.sources),
    payload.localOnly ? 1 : 0,
    payload.verifiedAt,
    rev,
    payload.createdAt,
    payload.updatedAt,
    hlc,
    hostId
  )
  db.prepare('INSERT INTO pages_fts (page_id, title, body, tags) VALUES (?, ?, ?, ?)').run(
    pageId,
    payload.title,
    payload.body,
    payload.tags.join(' ')
  )
}
