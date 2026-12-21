import { createHash } from 'node:crypto'
import { LibsqlError, type Client, type InValue } from '@libsql/client'
import { installCapture, readSchema, type Row, type TableShape } from './change-capture.js'
import type { SqlStatement } from './standby-store.js'

export type PrimaryClient = Pick<Client, 'execute' | 'batch' | 'migrate'>

const STATEMENT_ERROR = /^SQLITE_(CONSTRAINT|ERROR|MISMATCH|RANGE|TOOBIG)/

/** Turso itself failed, as opposed to a problem with this copy. */
export class PrimaryUnavailableError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'primary unavailable', { cause })
  }
}

/** Turso as this service sees it: every call that gets no answer is reported as an outage. */
export class PrimaryConnection {
  constructor(
    private readonly client: PrimaryClient,
    private readonly onUnavailable: () => void
  ) {}

  readonly query = async (sql: string, args: InValue[] = []): Promise<Row[]> =>
    (await this.call(() => this.client.execute({ sql, args }))).rows as unknown as Row[]

  /** Reads that all see the same moment. */
  readonly snapshot = async (statements: SqlStatement[]): Promise<Row[][]> =>
    (await this.call(() => this.client.batch(statements, 'read'))).map(
      (result) => result.rows as unknown as Row[]
    )

  /** `migrate` is the one libSQL batch that runs with foreign keys off. */
  async replay(statements: SqlStatement[]): Promise<void> {
    await this.call(() => this.client.migrate(statements))
  }

  async capture(tables: TableShape[]): Promise<void> {
    await this.call(() => installCapture(this.client, tables))
  }

  async schema() {
    const schema = await readSchema(this.query)
    return { ...schema, digest: createHash('sha256').update(schema.ddl.join(';\n')).digest('hex') }
  }

  /** Reads and writes, because Turso can block either one alone. */
  async probe(at: number, timeoutMs: number): Promise<boolean> {
    const { promise: late, reject } = Promise.withResolvers<never>()
    const timer = setTimeout(() => reject(new Error('probe timed out')), timeoutMs)
    try {
      await this.call(() =>
        Promise.race([
          late,
          this.client.batch(
            [
              'SELECT applying FROM replication_gate WHERE id = 1',
              { sql: 'UPDATE replication_gate SET heartbeat = ? WHERE id = 1', args: [at] }
            ],
            'write'
          )
        ])
      )
      return true
    } catch {
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  private async call<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      // It answered; the statement was wrong.
      if (error instanceof LibsqlError && STATEMENT_ERROR.test(error.code)) {
        throw error
      }
      this.onUnavailable()
      throw new PrimaryUnavailableError(error)
    }
  }
}
