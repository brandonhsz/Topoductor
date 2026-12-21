import {
  applyStatements,
  CHANGES_PER_ROUND,
  readChangeSet,
  type Row,
  type TableShape
} from './change-capture.js'
import type { PrimaryConnection } from './primary-connection.js'
import type { SqlStatement, StandbyStore } from './standby-store.js'

/** Gives Turso what changed here during an outage. */
export class ChangeReturn {
  constructor(
    private readonly primary: PrimaryConnection,
    private readonly store: StandbyStore,
    private readonly tables: ReadonlyMap<string, TableShape>
  ) {}

  /** Writes Turso took that never reached this copy; a row also changed here keeps this copy's. */
  async mergeStragglers(): Promise<{ merged: number; kept: number }> {
    const total = { merged: 0, kept: 0 }
    for (;;) {
      const set = await readChangeSet(
        this.primary.snapshot,
        this.tables,
        this.store.state().pullCursor
      )
      const ours = new Set(
        this.store
          .query('SELECT tbl, row_key FROM replication_changes')
          .map((row) => rowId(String(row.tbl), JSON.parse(String(row.row_key))))
      )
      const changes = set.changes.filter(
        (change) => !ours.has(rowId(change.table, JSON.parse(change.key)))
      )
      const rows = set.rows.filter(
        ({ table, row }) =>
          !ours.has(
            rowId(
              table.name,
              table.primaryKey.map((column) => row[column])
            )
          )
      )
      this.store.replay(changes.length > 0 ? applyStatements({ changes, rows }, this.tables) : [], {
        pullCursor: set.cursor
      })
      total.merged += changes.length
      total.kept += set.changes.length - changes.length
      if (set.changes.length < CHANGES_PER_ROUND) {
        return total
      }
    }
  }

  /** Pushes until a round moves fewer rows than `below`. */
  async push(below: number): Promise<void> {
    for (;;) {
      const set = await readChangeSet(
        this.snapshotStore,
        this.tables,
        this.store.state().pushCursor
      )
      if (set.changes.length > 0) {
        await this.primary.replay(applyStatements(set, this.tables))
        this.store.setState({ pushCursor: set.cursor })
      }
      if (set.changes.length < below) {
        return
      }
    }
  }

  private readonly snapshotStore = async (statements: SqlStatement[]): Promise<Row[][]> =>
    this.store.batch(statements).map((result) => result.rows)
}

const rowId = (table: string, key: unknown) => `${table}\0${JSON.stringify(key)}`
