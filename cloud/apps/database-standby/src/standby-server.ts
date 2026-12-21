import { createHash, timingSafeEqual } from 'node:crypto'
import type { InValue } from '@libsql/client'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { WrongModeError, type StandbyCoordinator } from './standby-coordinator.js'
import type { SqlResult } from './standby-store.js'

const MAX_BODY_BYTES = 32 * 1024 * 1024

// Blobs travel as base64; every other SQLite value is already JSON.
const WireValue = z.union([
  z.string(),
  z.number(),
  z.null(),
  z
    .object({ blob: z.string() })
    .strict()
    .transform(({ blob }): Uint8Array => Buffer.from(blob, 'base64'))
])
const ExecuteBody = z.object({
  statements: z
    .array(z.object({ sql: z.string(), args: z.array(WireValue) }))
    .min(1)
    .max(1_000)
})
const PinBody = z.object({ pinned: z.boolean() })

const toWire = (value: unknown) =>
  value instanceof Uint8Array ? { blob: Buffer.from(value).toString('base64') } : value

const resultToWire = (result: SqlResult) => ({
  ...result,
  rows: result.rows.map((row) => result.columns.map((column) => toWire(row[column])))
})

export function createStandbyServer(coordinator: StandbyCoordinator, secret: string): Hono {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  const expected = digest(`Bearer ${secret}`)
  const app = new Hono()

  // Fails when this copy could not take over, so an outside monitor hears before it is needed.
  app.get('/health', (context) => {
    const { mode, ready, lagMs, primaryFailingSince } = coordinator.status()
    const healthy = ready && (mode === 'standby' || (lagMs !== null && lagMs < 60_000))
    return context.json(
      { ok: healthy, mode, ready, lagMs, primaryDown: primaryFailingSince !== null },
      healthy ? 200 : 503
    )
  })

  app.use('/v1/*', async (context, next) => {
    if (!timingSafeEqual(digest(context.req.header('authorization') ?? ''), expected)) {
      return context.json({ error: 'unauthorized' }, 401)
    }
    return next()
  })
  app.use('/v1/*', bodyLimit({ maxSize: MAX_BODY_BYTES }))

  app.get('/v1/status', (context) => context.json(coordinator.status()))
  app.post('/v1/failure-reports', async (context) =>
    context.json({ mode: await coordinator.reportFailure() })
  )
  app.post('/v1/pin', async (context) => {
    const body = PinBody.safeParse(await context.req.json().catch(() => null))
    return body.success
      ? context.json({ mode: coordinator.pin(body.data.pinned) })
      : context.json({ error: 'invalid_request' }, 400)
  })
  app.post('/v1/execute', async (context) => {
    const body = ExecuteBody.safeParse(await context.req.json().catch(() => null))
    if (!body.success) {
      return context.json({ error: 'invalid_request' }, 400)
    }
    if (coordinator.handingBack) {
      return context.json({ error: 'handing_back' }, 503)
    }
    try {
      const statements = body.data.statements.map(({ sql, args }) => ({
        sql,
        args: args as InValue[]
      }))
      return context.json({ results: coordinator.execute(statements).map(resultToWire) })
    } catch (error) {
      if (error instanceof WrongModeError) {
        return context.json({ error: 'primary_active' }, 409)
      }
      return context.json(
        { error: 'sql_error', message: error instanceof Error ? error.message : 'unknown' },
        422
      )
    }
  })
  app.onError((error, context) => {
    console.warn(JSON.stringify({ event: 'topo_standby_request_failed', error: error.name }))
    return context.json({ error: 'internal' }, 500)
  })
  return app
}
