import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient, LibsqlError, type Client } from '@libsql/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_TIMINGS, StandbyCoordinator } from '../../database-standby/src/standby-coordinator'
import { createStandbyServer } from '../../database-standby/src/standby-server'
import { StandbyStore } from '../../database-standby/src/standby-store'
import { applySchemaMigrations } from '../src/database/schema-migrations'
import { withStandby, type DatabaseClient } from '../src/database/standby-failover'

const SECRET = 'standby-secret-standby-secret-standby'
const insertBlob = (id: string) => ({
  sql: 'INSERT INTO stored_blob_chunks (blob_id, idx, data) VALUES (?, ?, ?)',
  args: [id, 0, new Uint8Array([0, 255, 16])]
})

let folder: string
let turso: Client
let store: StandbyStore
let coordinator: StandbyCoordinator
let database: DatabaseClient
let tursoDown: boolean
let standbyDown: boolean
let tursoCalls: number
let clock: number

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'topo-failover-'))
  tursoDown = false
  standbyDown = false
  tursoCalls = 0
  clock = Date.now()
  turso = createClient({ url: `file:${join(folder, 'turso.sqlite')}` })
  await applySchemaMigrations(turso)
  const reach =
    <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      tursoCalls += 1
      if (tursoDown) {
        throw new LibsqlError('Operation was blocked: SQL read operations are forbidden', 'BLOCKED')
      }
      return call(...args)
    }
  const primary = {
    execute: reach((statement: string) => turso.execute(statement)) as Client['execute'],
    batch: reach(turso.batch.bind(turso)) as Client['batch'],
    migrate: reach(turso.migrate.bind(turso)) as Client['migrate'],
    close: () => {}
  }
  store = new StandbyStore(join(folder, 'standby.sqlite'))
  const timings = { ...DEFAULT_TIMINGS, confirmProbeMs: 1 }
  coordinator = new StandbyCoordinator(
    primary,
    store,
    timings,
    () => clock,
    () => {}
  )
  await coordinator.tick()
  const server = createStandbyServer(coordinator, SECRET)
  const standbyFetch: typeof fetch = async (input, init) => {
    if (standbyDown) {
      throw new TypeError('fetch failed')
    }
    return server.request(String(input), init)
  }
  database = withStandby(
    primary,
    { url: 'https://standby.test', secret: SECRET },
    standbyFetch,
    () => clock
  )
})

afterEach(() => {
  store.close()
  turso.close()
  try {
    rmSync(folder, { recursive: true, force: true })
  } catch {
    // Windows holds the libSQL file a moment longer.
  }
})

const blobs = async (source: Pick<Client, 'execute'>) =>
  (await source.execute('SELECT blob_id FROM stored_blob_chunks ORDER BY blob_id')).rows.map(
    (row) => String(row.blob_id)
  )

async function recover() {
  tursoDown = false
  for (let round = 0; round < 20; round++) {
    clock += 20_000
    await coordinator.tick()
  }
}

describe('Turso with a standby', () => {
  it('copies the real schema and answers from it within the request that failed', async () => {
    await database.execute(insertBlob('before'))
    clock += 2_000
    await coordinator.tick()
    expect(coordinator.status()).toMatchObject({ ready: true, lastError: null })

    tursoDown = true
    const { rows } = await database.execute('SELECT blob_id, data FROM stored_blob_chunks')
    expect(rows[0]?.blob_id).toBe('before')
    expect(new Uint8Array(rows[0]?.data as ArrayBuffer)).toEqual(new Uint8Array([0, 255, 16]))

    // Once told, it no longer tries Turso first.
    const calls = tursoCalls
    await database.batch([insertBlob('during'), insertBlob('during-2')], 'write')
    expect(tursoCalls).toBe(calls)

    await recover()
    expect(await blobs(database)).toEqual(['before', 'during', 'during-2'])
    expect(await blobs(turso)).toEqual(['before', 'during', 'during-2'])
    await database.execute(insertBlob('later'))
    expect(await blobs(turso)).toContain('later')
  })

  it('reports a broken constraint the same way from either side', async () => {
    const duplicate = [insertBlob('same'), insertBlob('same')]
    const failure = () => database.batch(duplicate, 'write').catch((error: unknown) => error)
    const onTurso = await failure()
    tursoDown = true
    const onStandby = await failure()
    for (const error of [onTurso, onStandby]) {
      expect(error).toBeInstanceOf(LibsqlError)
      expect(String(error)).toMatch(/UNIQUE/i)
    }
    expect(coordinator.mode()).toBe('standby')
    // The whole batch rolled back.
    expect(await blobs(database)).toEqual([])
  })

  it('works on Turso alone while the standby is unreachable', async () => {
    standbyDown = true
    await database.execute(insertBlob('alone'))
    expect(await blobs(database)).toEqual(['alone'])
    tursoDown = true
    await expect(blobs(database)).rejects.toThrow('Operation was blocked')
  })

  it('never writes to Turso behind a standby that was serving', async () => {
    tursoDown = true
    await blobs(database)
    tursoDown = false
    standbyDown = true
    clock += 60_000
    await expect(database.execute(insertBlob('split'))).rejects.toThrow('fetch failed')
    expect(await blobs(turso)).toEqual([])
  })

  it('waits through the moment of handing back', async () => {
    tursoDown = true
    await blobs(database)
    coordinator.handingBack = true
    const waiting = database.execute(insertBlob('waited'))
    setTimeout(() => {
      coordinator.handingBack = false
    }, 50)
    await waiting
    expect(await blobs(database)).toEqual(['waited'])
  })
})

describe('the standby service', () => {
  it('refuses callers without the secret and shows only its health to anyone', async () => {
    const server = createStandbyServer(coordinator, SECRET)
    for (const path of ['/v1/status', '/v1/execute', '/v1/pin', '/v1/failure-reports']) {
      expect((await server.request(path, { method: 'POST' })).status).toBe(401)
    }
    const health = await server.request('/health')
    expect(health.status).toBe(200)
    expect(await health.json()).toMatchObject({ ok: true, mode: 'primary' })
    clock += 5 * 60_000
    expect((await server.request('/health')).status).toBe(503)
  })
})
