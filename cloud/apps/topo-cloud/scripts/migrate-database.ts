import { applySchemaMigrations } from '../src/database/schema-migrations'
import { isStandbyServing } from '../src/database/standby-failover'
import { openDatabaseClient, readDatabaseConfig } from '../src/database/topo-cloud-database'

const config = readDatabaseConfig()
if (config.standby && (await isStandbyServing(config.standby))) {
  throw new Error('The standby is serving; migrate once Turso has taken over again.')
}
const client = openDatabaseClient(config)
try {
  const applied = await applySchemaMigrations(client)
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.')
} finally {
  client.close()
}
