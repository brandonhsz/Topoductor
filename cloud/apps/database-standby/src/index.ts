import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { createClient } from '@libsql/client'
import { z } from 'zod'
import { StandbyCoordinator } from './standby-coordinator.js'
import { createStandbyServer } from './standby-server.js'
import { StandbyStore } from './standby-store.js'

const PRIMARY_TIMEOUT_MS = 20_000
const FOLLOW_INTERVAL_MS = 2_000

const config = z
  .object({
    TURSO_DATABASE_URL: z.string().min(1),
    TURSO_AUTH_TOKEN: z.string().min(1),
    TOPO_DATABASE_STANDBY_SECRET: z.string().min(32),
    DATA_DIR: z.string().default('.data'),
    PORT: z.coerce.number().int().default(8080)
  })
  .parse(process.env)

mkdirSync(config.DATA_DIR, { recursive: true })
const store = new StandbyStore(join(config.DATA_DIR, 'standby.sqlite'))
const primary = createClient({
  url: config.TURSO_DATABASE_URL.replace(/^libsql:/, 'https:'),
  authToken: config.TURSO_AUTH_TOKEN,
  fetch: (request: Request) => fetch(request, { signal: AbortSignal.timeout(PRIMARY_TIMEOUT_MS) })
})
const coordinator = new StandbyCoordinator(primary, store)
const server = serve({
  fetch: createStandbyServer(coordinator, config.TOPO_DATABASE_STANDBY_SECRET).fetch,
  port: config.PORT
})

let timer: NodeJS.Timeout | undefined
let stopping = false
async function follow(): Promise<void> {
  await coordinator.tick()
  if (!stopping) {
    timer = setTimeout(() => void follow(), FOLLOW_INTERVAL_MS)
  }
}
void follow()

function shutdown(): void {
  if (stopping) {
    return
  }
  stopping = true
  clearTimeout(timer)
  server.close(() => {
    store.close()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 9_000).unref()
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
