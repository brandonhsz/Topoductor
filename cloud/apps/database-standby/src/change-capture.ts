import type { Client, InValue } from '@libsql/client'

/** Rows that changed, compacted to one entry each, so either side can be replayed onto the other. */
export type ChangedRow = { seq: number; table: string; key: string }
export type TableShape = { name: string; columns: string[]; primaryKey: string[] }
export type Row = Record<string, unknown>
export type RowQuery = (sql: string, args?: InValue[]) => Promise<Row[]>

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`

const OWN_TABLES = `name NOT LIKE 'sqlite_%' AND name NOT LIKE 'replication_%' AND name NOT LIKE 'libsql_%' AND name NOT LIKE '_litestream%'`

// `applying` silences the triggers while the other side's changes are being replayed.
export const CAPTURE_TABLES = [
  `CREATE TABLE IF NOT EXISTS replication_changes (
     seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, row_key TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS replication_changes_by_row ON replication_changes (tbl, row_key)`,
  `CREATE TABLE IF NOT EXISTS replication_gate (
     id INTEGER PRIMARY KEY CHECK (id = 1), applying INTEGER NOT NULL, heartbeat INTEGER NOT NULL)`,
  `INSERT OR IGNORE INTO replication_gate (id, applying, heartbeat) VALUES (1, 0, 0)`
]

export async function readSchema(
  query: RowQuery
): Promise<{ tables: TableShape[]; ddl: string[] }> {
  const objects = await query(
    `SELECT type, name, tbl_name, sql FROM sqlite_master
     WHERE sql IS NOT NULL AND ${OWN_TABLES} AND tbl_name NOT LIKE 'replication_%'
     ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name`
  )
  const tables: TableShape[] = []
  for (const object of objects.filter((entry) => entry.type === 'table')) {
    const name = String(object.name)
    const columns = await query(
      `SELECT name, pk FROM pragma_table_info(${literal(name)}) ORDER BY cid`
    )
    const primaryKey = columns
      .filter((column) => Number(column.pk) > 0)
      .sort((a, b) => Number(a.pk) - Number(b.pk))
      .map((column) => String(column.name))
    if (primaryKey.length === 0) {
      throw new Error(`table ${name} has no primary key to replicate by`)
    }
    tables.push({ name, columns: columns.map((column) => String(column.name)), primaryKey })
  }
  return { tables, ddl: objects.map((object) => String(object.sql)) }
}

export function captureTriggers(table: TableShape): string[] {
  const key = (row: 'NEW' | 'OLD') =>
    `json_array(${table.primaryKey.map((column) => `${row}.${quoted(column)}`).join(', ')})`
  // Delete then insert: an outer INSERT OR IGNORE would override an upsert clause in here.
  const record = (row: 'NEW' | 'OLD') =>
    `DELETE FROM replication_changes WHERE tbl = ${literal(table.name)} AND row_key = ${key(row)};
     INSERT INTO replication_changes (tbl, row_key) VALUES (${literal(table.name)}, ${key(row)});`
  const trigger = (name: string, event: string, body: string, when = '') =>
    `CREATE TRIGGER IF NOT EXISTS ${quoted(`replication_${name}_${table.name}`)}
     AFTER ${event} ON ${quoted(table.name)}
     WHEN ${when} (SELECT applying FROM replication_gate WHERE id = 1) = 0
     BEGIN ${body} END`
  return [
    trigger('insert', 'INSERT', record('NEW')),
    trigger('update', 'UPDATE', record('NEW')),
    trigger(
      'rekey',
      `UPDATE OF ${table.primaryKey.map(quoted).join(', ')}`,
      record('OLD'),
      `${key('OLD')} <> ${key('NEW')} AND`
    ),
    trigger('delete', 'DELETE', record('OLD'))
  ]
}

/** Rows moved per round, so a long outage never becomes one request Turso would refuse. */
export const CHANGES_PER_ROUND = 100
const CHANGES_AFTER = `SELECT seq, tbl, row_key FROM replication_changes WHERE seq > ? ORDER BY seq LIMIT ${CHANGES_PER_ROUND}`

export const toChangedRow = (row: Row): ChangedRow => ({
  seq: Number(row.seq),
  table: String(row.tbl),
  key: String(row.row_key)
})

/** The rows named by the changes after a cursor, as they are now; a missing one was deleted. */
function changedRowsStatement(table: TableShape, after: number): { sql: string; args: InValue[] } {
  const join = table.primaryKey
    .map((column, index) => `t.${quoted(column)} = json_extract(c.row_key, '$[${index}]')`)
    .join(' AND ')
  return {
    // CROSS JOIN pins the order: a few changes look rows up, never the other way round.
    sql: `SELECT t.* FROM (${CHANGES_AFTER}) c CROSS JOIN ${quoted(table.name)} t ON ${join}
          WHERE c.tbl = ?`,
    args: [after, table.name]
  }
}

export type ChangeSet = {
  cursor: number
  changes: ChangedRow[]
  rows: { table: TableShape; row: Row }[]
}

/** One consistent snapshot of what changed after a cursor; `batch` must run in one transaction. */
export async function readChangeSet(
  batch: (statements: { sql: string; args: InValue[] }[]) => Promise<Row[][]>,
  tables: ReadonlyMap<string, TableShape>,
  after: number
): Promise<ChangeSet> {
  const log = { sql: CHANGES_AFTER, args: [after] }
  let changes = ((await batch([log]))[0] ?? []).map(toChangedRow)
  for (;;) {
    if (changes.length === 0) {
      return { cursor: after, changes, rows: [] }
    }
    const touched = [...new Set(changes.map((change) => change.table))].map((name) => {
      const table = tables.get(name)
      if (!table) {
        throw new Error(`change for unknown table ${name}`)
      }
      return table
    })
    const [again = [], ...rowSets] = await batch([
      log,
      ...touched.map((table) => changedRowsStatement(table, after))
    ])
    changes = again.map(toChangedRow)
    // A table first touched between the two reads needs its rows as well.
    if (changes.every((change) => touched.some((table) => table.name === change.table))) {
      return {
        cursor: changes.at(-1)?.seq ?? after,
        changes,
        rows: touched.flatMap((table, index) =>
          (rowSets[index] ?? []).map((row) => ({ table, row }))
        )
      }
    }
  }
}

/**
 * Statements that make the target hold exactly the change set. Run them in one transaction with
 * foreign keys off: a cascade would delete children that never changed.
 */
export function applyStatements(
  set: Pick<ChangeSet, 'changes' | 'rows'>,
  tables: ReadonlyMap<string, TableShape>
): { sql: string; args: InValue[] }[] {
  return [
    { sql: 'UPDATE replication_gate SET applying = 1 WHERE id = 1', args: [] },
    // All deletes first, so a unique value moving between two changed rows never collides.
    ...set.changes.map((change) => {
      const table = tables.get(change.table)!
      return {
        sql: `DELETE FROM ${quoted(table.name)} WHERE ${table.primaryKey
          .map((column, index) => `${quoted(column)} = json_extract(?1, '$[${index}]')`)
          .join(' AND ')}`,
        args: [change.key]
      }
    }),
    ...set.rows.map(({ table, row }) => insertRow(table, row)),
    { sql: 'UPDATE replication_gate SET applying = 0 WHERE id = 1', args: [] }
  ]
}

export function insertRow(table: TableShape, row: Row): { sql: string; args: InValue[] } {
  return {
    sql: `INSERT OR REPLACE INTO ${quoted(table.name)} (${table.columns.map(quoted).join(', ')})
          VALUES (${table.columns.map(() => '?').join(', ')})`,
    args: table.columns.map((column) => row[column] as InValue)
  }
}

export function tablePage(
  table: TableShape,
  after: number,
  limit: number
): { sql: string; args: InValue[] } {
  return {
    sql: `SELECT rowid AS replication_rowid, * FROM ${quoted(table.name)} WHERE rowid > ? ORDER BY rowid LIMIT ?`,
    args: [after, limit]
  }
}

export async function installCapture(
  client: Pick<Client, 'batch'>,
  tables: TableShape[]
): Promise<void> {
  await client.batch([...CAPTURE_TABLES, ...tables.flatMap(captureTriggers)], 'write')
}
