import {
  applyStatements,
  CAPTURE_TABLES,
  captureTriggers,
  CHANGES_PER_ROUND,
  insertRow,
  readChangeSet,
  tablePage,
  type TableShape
} from './change-capture.js'
import type { PrimaryConnection } from './primary-connection.js'
import type { StandbyStore } from './standby-store.js'

const COPY_PAGE = 50

export type FullCopy = { store: StandbyStore; tables: Map<string, TableShape>; rows: number }

/** Copies Turso into a new file beside the current one; the caller swaps it in. */
export async function copyPrimary(
  primary: PrimaryConnection,
  current: StandbyStore,
  now: () => number
): Promise<FullCopy> {
  const { tables: shapes, ddl, digest } = await primary.schema()
  if (shapes.length === 0) {
    throw new Error('primary has no tables yet')
  }
  // Capture is on before the first page is read, so later changes replay over the copy.
  await primary.capture(shapes)
  const [head] = await primary.query('SELECT COALESCE(MAX(seq), 0) AS seq FROM replication_changes')
  const tables = new Map(shapes.map((table) => [table.name, table]))
  const store = current.startReplacement([...ddl, ...CAPTURE_TABLES])
  try {
    let rows = 0
    for (const table of shapes) {
      rows += await copyTable(primary, store, table)
    }
    let pullCursor = Number(head?.seq ?? 0)
    let syncedAt: number
    let moved: number
    do {
      syncedAt = now()
      const set = await readChangeSet(primary.snapshot, tables, pullCursor)
      store.replay(applyStatements(set, tables))
      pullCursor = set.cursor
      moved = set.changes.length
    } while (moved === CHANGES_PER_ROUND)
    store.batch(
      shapes.flatMap(captureTriggers).map((sql) => ({ sql, args: [] })),
      { pullCursor, syncedAt, schema: digest }
    )
    return { store, tables, rows }
  } catch (error) {
    store.close()
    throw error
  }
}

async function copyTable(
  primary: PrimaryConnection,
  store: StandbyStore,
  table: TableShape
): Promise<number> {
  let copied = 0
  let after = Number.MIN_SAFE_INTEGER
  for (;;) {
    const { sql, args } = tablePage(table, after, COPY_PAGE)
    const rows = await primary.query(sql, args)
    store.replay(rows.map((row) => insertRow(table, row)))
    copied += rows.length
    if (rows.length < COPY_PAGE) {
      return copied
    }
    after = Number(rows.at(-1)?.replication_rowid)
  }
}
