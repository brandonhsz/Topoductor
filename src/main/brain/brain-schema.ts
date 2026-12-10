import type { SqliteMigration } from '../sqlite/sqlite-schema-write-floor'

// remove_diacritics: "expiro" finds "expiró". Prose, so "mergear." ends at the period; a quoted
// path or identifier still matches as a phrase of its pieces.
const TOKENIZER = `tokenize="unicode61 remove_diacritics 2 tokenchars '_'"`

// `ops` is the source of truth and only grows; `pages` and `pages_fts` are rebuilt from it, so sync
// (phase 2) exchanges ops only. A deleted page keeps its row as a tombstone so a late op can't revive it.
const V1 = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ops (
  host_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  hlc INTEGER NOT NULL,
  page_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('put', 'delete')),
  base_rev TEXT,
  payload TEXT,
  author TEXT NOT NULL,
  PRIMARY KEY (host_id, seq)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS ops_page ON ops(page_id, hlc);
CREATE TABLE IF NOT EXISTS pages (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  tags TEXT NOT NULL,
  sources TEXT NOT NULL,
  local_only INTEGER NOT NULL,
  verified_at INTEGER,
  rev TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  hlc INTEGER NOT NULL,
  host_id TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS pages_scope_slug ON pages(scope, slug);
CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
  page_id UNINDEXED, title, body, tags, ${TOKENIZER}
);
CREATE TABLE IF NOT EXISTS inbox (
  id TEXT PRIMARY KEY,
  page_id TEXT,
  scope TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  tags TEXT NOT NULL,
  sources TEXT NOT NULL,
  reason TEXT NOT NULL,
  proposed_by TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);
CREATE INDEX IF NOT EXISTS inbox_status ON inbox(status, created_at);
`

// Searches that found nothing: the evidence phase 4 (semantic search) waits for. Local, never synced.
const V2 = `
CREATE TABLE IF NOT EXISTS search_misses (
  query TEXT NOT NULL,
  scopes TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS search_misses_at ON search_misses(at);
`

export const BRAIN_MIGRATIONS: readonly SqliteMigration[] = [
  { sql: V1, raisesWriteFloor: true },
  { sql: V2, raisesWriteFloor: false }
]
