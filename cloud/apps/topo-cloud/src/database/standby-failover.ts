import { setTimeout as sleep } from 'node:timers/promises'
import {
  LibsqlError,
  type Client,
  type InStatement,
  type InValue,
  type ResultSet,
  type Row
} from '@libsql/client'
import { z } from 'zod'

/** The part of a libSQL client this app uses. */
export type DatabaseClient = Pick<Client, 'execute' | 'batch' | 'close'>
export type StandbyConfig = { url: string; secret: string }

type Mode = 'primary' | 'standby'

// How long an instance may act on a mode it read; bounds writes that still reach Turso after a switch.
const MODE_TTL_MS = 5_000
const MODE_TIMEOUT_MS = 800
const REPORT_TIMEOUT_MS = 12_000
const EXECUTE_TIMEOUT_MS = 10_000
const HANDOVER_WAIT_MS = 10_000
const HANDOVER_RETRY_MS = 200

const ModeAnswer = z.object({ mode: z.enum(['primary', 'standby']) })
const WireValue = z.union([
  z.string(),
  z.number(),
  z.null(),
  z.object({ blob: z.string() }).transform(({ blob }) => {
    const bytes = Buffer.from(blob, 'base64')
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  })
])
const ExecuteAnswer = z.object({
  results: z.array(
    z.object({
      columns: z.array(z.string()),
      rows: z.array(z.array(WireValue)),
      rowsAffected: z.number(),
      lastInsertRowid: z.number().nullable()
    })
  )
})
const ErrorAnswer = z.object({ error: z.string(), message: z.string().optional() })

function wireValue(value: InValue): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'number') {
    return value
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0
  }
  if (typeof value === 'bigint') {
    return Number(value)
  }
  if (value instanceof Date) {
    return value.valueOf()
  }
  const bytes = ArrayBuffer.isView(value)
    ? Buffer.from(value.buffer, value.byteOffset, value.byteLength)
    : Buffer.from(value)
  return { blob: bytes.toString('base64') }
}

function wireStatement(statement: InStatement): { sql: string; args: unknown[] } {
  if (typeof statement === 'string') {
    return { sql: statement, args: [] }
  }
  const args = statement.args ?? []
  if (!Array.isArray(args)) {
    throw new TypeError('the standby takes positional arguments only')
  }
  return { sql: statement.sql, args: args.map(wireValue) }
}

function toResultSet(result: z.infer<typeof ExecuteAnswer>['results'][number]): ResultSet {
  const { columns, rowsAffected } = result
  return {
    columns,
    columnTypes: columns.map(() => ''),
    rows: result.rows.map(
      (values) =>
        Object.fromEntries(
          columns.map((column, index) => [column, values[index]])
        ) as unknown as Row
    ),
    rowsAffected,
    lastInsertRowid: result.lastInsertRowid === null ? undefined : BigInt(result.lastInsertRowid),
    toJSON: () => result
  }
}

export async function isStandbyServing({ url, secret }: StandbyConfig): Promise<boolean> {
  const response = await fetch(new URL('/v1/status', url), {
    headers: { authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(REPORT_TIMEOUT_MS)
  })
  return ModeAnswer.parse(await response.json()).mode === 'standby'
}

/** Turso answered and rejected the statement itself, so another database would too. */
const isStatementError = (error: unknown) =>
  error instanceof LibsqlError &&
  /^SQLITE_(CONSTRAINT|ERROR|MISMATCH|RANGE|TOOBIG)/.test(error.code)

/**
 * Turso, with the Fly copy behind it. The copy's service alone decides who serves; this only
 * reports what it sees and follows the answer, so instances never disagree for long.
 */
export function withStandby(
  primary: DatabaseClient,
  standby: StandbyConfig,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now
): DatabaseClient {
  let mode: Mode = 'primary'
  let modeReadAt = Number.NEGATIVE_INFINITY

  const call = (path: string, timeoutMs: number, body?: unknown) =>
    fetcher(new URL(path, standby.url), {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${standby.secret}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store'
    })

  async function readMode(answer: Promise<Response>): Promise<Mode> {
    try {
      const response = await answer
      if (response.ok) {
        mode = ModeAnswer.parse(await response.json()).mode
      }
    } catch {
      // Without the standby's word the last known mode stands; at first that is Turso.
    }
    modeReadAt = now()
    return mode
  }

  const currentMode = async () =>
    now() - modeReadAt < MODE_TTL_MS ? mode : readMode(call('/v1/status', MODE_TIMEOUT_MS))

  /** Null when Turso is serving again. */
  async function onStandby(statements: InStatement[]): Promise<ResultSet[] | null> {
    const body = { statements: statements.map(wireStatement) }
    const deadline = now() + HANDOVER_WAIT_MS
    for (;;) {
      const response = await call('/v1/execute', EXECUTE_TIMEOUT_MS, body)
      if (response.ok) {
        return ExecuteAnswer.parse(await response.json()).results.map(toResultSet)
      }
      const { error, message } = ErrorAnswer.parse(await response.json())
      if (error === 'primary_active') {
        mode = 'primary'
        modeReadAt = now()
        return null
      }
      if (error === 'sql_error') {
        throw new LibsqlError(message ?? 'statement failed', 'SQLITE_ERROR')
      }
      if (error !== 'handing_back' || now() >= deadline) {
        throw new Error(`database standby answered ${error}`)
      }
      await sleep(HANDOVER_RETRY_MS)
    }
  }

  async function run<T>(
    statements: InStatement[],
    onPrimary: () => Promise<T>,
    fromStandby: (results: ResultSet[]) => T
  ): Promise<T> {
    if ((await currentMode()) === 'standby') {
      const results = await onStandby(statements)
      if (results) {
        return fromStandby(results)
      }
    }
    try {
      return await onPrimary()
    } catch (error) {
      if (isStatementError(error)) {
        throw error
      }
      if ((await readMode(call('/v1/failure-reports', REPORT_TIMEOUT_MS, {}))) !== 'standby') {
        throw error
      }
      const results = await onStandby(statements)
      if (!results) {
        throw error
      }
      return fromStandby(results)
    }
  }

  const execute = (statement: InStatement | string, args?: unknown) => {
    const full = (args === undefined ? statement : { sql: String(statement), args }) as InStatement
    return run(
      [full],
      () => primary.execute(full),
      (results) => results[0]!
    )
  }
  const batch: Client['batch'] = (statements, batchMode) => {
    const plain = statements.map((entry): InStatement =>
      Array.isArray(entry) ? { sql: entry[0], args: entry[1] } : entry
    )
    return run(
      plain,
      () => primary.batch(plain, batchMode),
      (results) => results
    )
  }
  return { execute: execute as Client['execute'], batch, close: () => primary.close() }
}
