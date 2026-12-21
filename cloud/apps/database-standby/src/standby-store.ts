import { renameSync, rmSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { InValue } from '@libsql/client'
import type { Row } from './change-capture.js'

export type SqlStatement = { sql: string; args: InValue[] }
export type SqlResult = {
  columns: string[]
  rows: Row[]
  rowsAffected: number
  lastInsertRowid: number | null
}

/** Who answers: Turso, this copy, or nobody for the moment it takes to hand back. */
export type StandbyMode = 'primary' | 'standby'
export type StandbyState = {
  mode: StandbyMode
  pullCursor: number
  pushCursor: number
  /** Last time this copy matched Turso; 0 until the first full copy. */
  syncedAt: number
  failingSince: number | null
  schema: string
  /** A drill: this copy serves until released, however healthy Turso is. */
  pinned: boolean
}

const INITIAL_STATE: StandbyState = {
  mode: 'primary',
  pullCursor: 0,
  pushCursor: 0,
  syncedAt: 0,
  failingSince: null,
  schema: '',
  pinned: false
}

function toSqlInput(value: InValue): SQLInputValue {
  if (typeof value === 'boolean') {
    return value ? 1 : 0
  }
  if (value instanceof Date) {
    return value.valueOf()
  }
  return value instanceof ArrayBuffer ? new Uint8Array(value) : (value as SQLInputValue)
}

/** This service's SQLite file. node:sqlite is synchronous, so a batch is atomic for every caller. */
export class StandbyStore {
  private database: DatabaseSync

  constructor(private readonly path: string) {
    this.database = this.open()
  }

  private open(): DatabaseSync {
    const database = new DatabaseSync(this.path)
    database.exec(
      'PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;' +
        'CREATE TABLE IF NOT EXISTS replication_standby (id INTEGER PRIMARY KEY CHECK (id = 1), state TEXT NOT NULL)'
    )
    return database
  }

  state(): StandbyState {
    const row = this.database.prepare('SELECT state FROM replication_standby WHERE id = 1').get()
    return row ? { ...INITIAL_STATE, ...JSON.parse(String(row.state)) } : INITIAL_STATE
  }

  setState(change: Partial<StandbyState>): StandbyState {
    const next = { ...this.state(), ...change }
    this.database
      .prepare('INSERT OR REPLACE INTO replication_standby (id, state) VALUES (1, ?)')
      .run(JSON.stringify(next))
    return next
  }

  batch(statements: readonly SqlStatement[], state?: Partial<StandbyState>): SqlResult[] {
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const results = statements.map((statement) => this.run(statement))
      if (state) {
        this.setState(state)
      }
      this.database.exec('COMMIT')
      return results
    } catch (error) {
      if (this.database.isTransaction) {
        this.database.exec('ROLLBACK')
      }
      throw error
    }
  }

  /** Replays the other side's rows; its own cascades already arrived as changes. */
  replay(statements: readonly SqlStatement[], state?: Partial<StandbyState>): void {
    this.database.exec('PRAGMA foreign_keys = OFF')
    try {
      this.batch(statements, state)
    } finally {
      this.database.exec('PRAGMA foreign_keys = ON')
    }
  }

  query(sql: string, args: InValue[] = []): Row[] {
    return this.run({ sql, args }).rows
  }

  /** An empty file to fill beside this one, so a copy that fails midway costs nothing. */
  startReplacement(ddl: readonly string[]): StandbyStore {
    const path = `${this.path}.next`
    for (const suffix of ['', '-wal', '-shm']) {
      rmSync(`${path}${suffix}`, { force: true })
    }
    const next = new StandbyStore(path)
    next.batch(ddl.map((sql) => ({ sql, args: [] })))
    return next
  }

  replaceWith(next: StandbyStore): void {
    next.close()
    this.close()
    renameSync(next.path, this.path)
    this.database = this.open()
  }

  close(): void {
    this.database.close()
  }

  private run({ sql, args }: SqlStatement): SqlResult {
    const statement = this.database.prepare(sql)
    const columns = statement.columns().map((column) => column.name)
    const bound = args.map(toSqlInput)
    if (columns.length > 0) {
      const rows = statement.all(...bound) as Row[]
      const writes = !/^\s*(select|explain|pragma)\b/i.test(sql)
      const changes = writes ? this.database.prepare('SELECT changes() AS n').get()?.n : 0
      return { columns, rows, rowsAffected: Number(changes), lastInsertRowid: null }
    }
    const result = statement.run(...bound)
    return {
      columns,
      rows: [],
      rowsAffected: Number(result.changes),
      lastInsertRowid: Number(result.lastInsertRowid)
    }
  }
}
