import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient, type Client } from '@libsql/client'
import { applySchemaMigrations } from './schema-migrations'

const DEV_DATABASE_URL = 'file:.data/topo-cloud.db'

export type DatabaseConfig = { url: string; authToken?: string; autoMigrate: boolean }

/** Turso in production; a local SQLite file for development and tests. */
export function readDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const url = env.TURSO_DATABASE_URL?.trim()
  const production = env.NODE_ENV === 'production'
  if (!url && production) {
    throw new Error('TURSO_DATABASE_URL is required in production')
  }
  const autoMigrate =
    env.TOPO_CLOUD_AUTO_MIGRATE === '1' || (env.TOPO_CLOUD_AUTO_MIGRATE !== '0' && !production)
  return {
    url: url || DEV_DATABASE_URL,
    authToken: env.TURSO_AUTH_TOKEN?.trim() || undefined,
    autoMigrate
  }
}

export function openDatabaseClient(config: DatabaseConfig): Client {
  if (config.url.startsWith('file:') && !config.url.startsWith('file::memory:')) {
    const location = config.url.slice('file:'.length).split('?')[0] ?? ''
    const path = location.startsWith('//') ? fileURLToPath(config.url) : resolve(/*turbopackIgnore: true*/ location)
    mkdirSync(dirname(path), { recursive: true })
  }
  return createClient({ url: config.url, authToken: config.authToken })
}

let opened: Promise<Client> | null = null

export function getDatabase(): Promise<Client> {
  opened ??= (async () => {
    const config = readDatabaseConfig()
    const client = openDatabaseClient(config)
    if (config.autoMigrate) {
      await applySchemaMigrations(client)
    }
    return client
  })().catch((error: unknown) => {
    opened = null
    throw error
  })
  return opened
}

/** Lets the next request open the database again, e.g. after a test points it elsewhere. */
export async function closeDatabase(): Promise<void> {
  const current = opened
  opened = null
  if (current) {
    ;(await current.catch(() => null))?.close()
  }
}
