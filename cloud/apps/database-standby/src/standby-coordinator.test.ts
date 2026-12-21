import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient, LibsqlError, type Client } from '@libsql/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StandbyCoordinator, DEFAULT_TIMINGS } from './standby-coordinator.js'
import { StandbyStore } from './standby-store.js'

const SCHEMA = [
  'CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)',
  'CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE)',
  'CREATE TABLE devices (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, idx INTEGER NOT NULL, data BLOB, PRIMARY KEY (user_id, idx))',
  'CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT)'
]
const MINUTE = 60_000

let folder: string
let turso: Client
let store: StandbyStore
let coordinator: StandbyCoordinator
let clock: number
let outage: 'none' | 'all' | 'writes'

/** Turso, with the ways it can fail. */
function primary(): Pick<Client, 'execute' | 'batch' | 'migrate'> {
  const check = (writes: boolean) => {
    if (outage === 'all' || (outage === 'writes' && writes)) {
      throw new LibsqlError('Operation was blocked', 'BLOCKED')
    }
  }
  return {
    execute: async (statement: Parameters<Client['batch']>[0][number]) => {
      check(false)
      return turso.execute(statement as string)
    },
    batch: async (statements, mode) => {
      check(mode === 'write')
      return turso.batch(statements, mode)
    },
    migrate: async (statements) => {
      check(true)
      return turso.migrate(statements)
    }
  } as Pick<Client, 'execute' | 'batch' | 'migrate'>
}

const open = () =>
  new StandbyCoordinator(
    primary(),
    store,
    { ...DEFAULT_TIMINGS, confirmProbeMs: 1 },
    () => clock,
    () => {}
  )
const run = (sql: string, args: (string | number)[] = []) =>
  coordinator.execute([{ sql, args }])[0]!
const copyRows = (sql: string) => store.query(sql).map((row) => ({ ...row }))
const tursoRows = async (sql: string) => (await turso.execute(sql)).rows.map((row) => ({ ...row }))
const step = async (ms = 2_000) => {
  clock += ms
  await coordinator.tick()
}
async function goDown(kind: 'all' | 'writes' = 'all') {
  outage = kind
  clock += 2_000
  return coordinator.reportFailure()
}
async function comeBack() {
  outage = 'none'
  for (let elapsed = 0; elapsed <= 6 * MINUTE; elapsed += 20_000) {
    await step(20_000)
  }
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'topo-standby-'))
  clock = 1_800_000_000_000
  outage = 'none'
  turso = createClient({ url: `file:${join(folder, 'turso.sqlite')}` })
  await turso.batch(SCHEMA, 'write')
  await turso.batch(
    [
      "INSERT INTO users VALUES ('u1', 'one@example.com'), ('u2', 'two@example.com')",
      "INSERT INTO devices VALUES ('u1', 0, x'00ff10'), ('u1', 1, NULL)",
      "INSERT INTO events (body) VALUES ('first')"
    ],
    'write'
  )
  store = new StandbyStore(join(folder, 'standby.sqlite'))
  coordinator = open()
  await coordinator.tick()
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

describe('following Turso', () => {
  it('copies what is there and then every change', async () => {
    expect(coordinator.status()).toMatchObject({ mode: 'primary', ready: true, lastError: null })
    expect(copyRows('SELECT hex(data) AS data FROM devices ORDER BY idx')).toEqual([
      { data: '00FF10' },
      { data: '' }
    ])
    await turso.batch(
      [
        "UPDATE users SET email = 'uno@example.com' WHERE id = 'u1'",
        "DELETE FROM users WHERE id = 'u2'",
        "INSERT INTO users VALUES ('u3', 'two@example.com')",
        'UPDATE devices SET idx = 7 WHERE idx = 1'
      ],
      'write'
    )
    await step()
    expect(copyRows('SELECT * FROM users ORDER BY id')).toEqual(
      await tursoRows('SELECT * FROM users ORDER BY id')
    )
    // Changing the parent row must not cascade its devices away.
    expect(copyRows('SELECT idx FROM devices ORDER BY idx')).toEqual([{ idx: 0 }, { idx: 7 }])
  })

  it('catches up over several rounds without calling itself current early', async () => {
    await turso.batch(
      Array.from({ length: 250 }, (_, i) => `INSERT INTO events (body) VALUES ('e${i}')`),
      'write'
    )
    await step()
    expect(coordinator.status().lagMs).toBe(2_000)
    await step()
    await step()
    expect(coordinator.status().lagMs).toBe(0)
    expect(copyRows('SELECT COUNT(*) AS n FROM events')).toEqual([{ n: 251 }])
  })

  it('takes a fresh copy when a migration lands', async () => {
    await step(11 * MINUTE)
    await turso.batch(
      [
        'ALTER TABLE users ADD COLUMN name TEXT',
        "INSERT INTO schema_migrations VALUES ('2', 1)",
        "UPDATE users SET name = 'Ana'"
      ],
      'write'
    )
    await step()
    await step()
    expect(copyRows('SELECT name FROM users')).toEqual([{ name: 'Ana' }, { name: 'Ana' }])
  })
})

describe('taking over', () => {
  it('ignores a report when Turso answers this service', async () => {
    expect(await coordinator.reportFailure()).toBe('primary')
  })

  it.each(['all', 'writes'] as const)('takes over when Turso blocks %s', async (kind) => {
    expect(await goDown(kind)).toBe('standby')
    run("INSERT INTO users VALUES ('u9', 'nine@example.com')")
    expect(run('SELECT COUNT(*) AS n FROM users').rows[0]).toMatchObject({ n: 3 })
  })

  it('never serves without a copy, or from one that was already old', async () => {
    outage = 'writes'
    clock += 30_000
    await coordinator.tick()
    clock += 60 * MINUTE
    // Down long before the report, but current when it went down.
    expect(await coordinator.reportFailure()).toBe('standby')

    const empty = new StandbyStore(join(folder, 'empty.sqlite'))
    const unseeded = new StandbyCoordinator(
      primary(),
      empty,
      { ...DEFAULT_TIMINGS, confirmProbeMs: 1 },
      () => clock,
      () => {}
    )
    expect(await unseeded.reportFailure()).toBe('primary')
    empty.close()
  })

  it('refuses a copy that had stopped following before the outage', async () => {
    clock += 11 * MINUTE
    expect(await goDown()).toBe('primary')
  })

  it('refuses callers while Turso serves', () => {
    expect(() => run('SELECT 1')).toThrow('mode is primary')
  })
})

describe('going back to Turso', () => {
  it('returns every change made here, then follows Turso again', async () => {
    await goDown()
    run("UPDATE users SET email = 'uno@example.com' WHERE id = 'u1'")
    run("INSERT INTO users VALUES ('u3', 'three@example.com')")
    run("DELETE FROM users WHERE id = 'u2'")
    for (let i = 0; i < 230; i++) {
      run('INSERT INTO events (body) VALUES (?)', [`fly ${i}`])
    }
    await comeBack()
    expect(coordinator.status()).toMatchObject({ mode: 'primary', lastError: null })
    for (const table of ['users', 'devices', 'events']) {
      const sql = `SELECT * FROM ${table} ORDER BY 1, 2`
      expect((await tursoRows(sql)).length).toBeGreaterThan(0)
      expect(JSON.stringify(await tursoRows(`SELECT COUNT(*) AS n FROM ${table}`))).toBe(
        JSON.stringify(copyRows(`SELECT COUNT(*) AS n FROM ${table}`))
      )
    }
    expect(await tursoRows('SELECT * FROM users ORDER BY id')).toEqual([
      { id: 'u1', email: 'uno@example.com' },
      { id: 'u3', email: 'three@example.com' }
    ])
    await turso.execute("INSERT INTO users VALUES ('u4', 'four@example.com')")
    await step()
    expect(copyRows("SELECT id FROM users WHERE id = 'u4'")).toEqual([{ id: 'u4' }])
  })

  it('keeps writes Turso took that this copy had not seen', async () => {
    await turso.batch(
      [
        "INSERT INTO events (body) VALUES ('unseen')",
        "UPDATE users SET email = 'late@example.com' WHERE id = 'u1'"
      ],
      'write'
    )
    await goDown()
    run("INSERT INTO events (body) VALUES ('on fly')")
    run("UPDATE users SET email = 'fly@example.com' WHERE id = 'u1'")
    await comeBack()
    expect(await tursoRows('SELECT body FROM events ORDER BY seq')).toEqual([
      { body: 'first' },
      { body: 'unseen' },
      { body: 'on fly' }
    ])
    expect(await tursoRows("SELECT email FROM users WHERE id = 'u1'")).toEqual([
      { email: 'fly@example.com' }
    ])
  })

  it('stays here while Turso keeps failing or only just came back', async () => {
    await goDown()
    await step(10 * MINUTE)
    expect(coordinator.mode()).toBe('standby')
    outage = 'none'
    await step(20_000)
    await step(4 * MINUTE)
    outage = 'all'
    await step(20_000)
    outage = 'none'
    await step(20_000)
    await step(4 * MINUTE)
    expect(coordinator.mode()).toBe('standby')
  })

  it('survives a restart in the middle of an outage', async () => {
    await goDown()
    run("INSERT INTO users VALUES ('u3', 'three@example.com')")
    store.close()
    store = new StandbyStore(join(folder, 'standby.sqlite'))
    coordinator = open()
    expect(coordinator.mode()).toBe('standby')
    await comeBack()
    expect(await tursoRows("SELECT id FROM users WHERE id = 'u3'")).toEqual([{ id: 'u3' }])
  })

  it('holds a drill until it is released', async () => {
    expect(coordinator.pin(true)).toBe('standby')
    await comeBack()
    expect(coordinator.mode()).toBe('standby')
    coordinator.pin(false)
    await comeBack()
    expect(coordinator.mode()).toBe('primary')
  })
})
