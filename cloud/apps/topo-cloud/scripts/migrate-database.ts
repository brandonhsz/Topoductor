import { applySchemaMigrations } from '../src/database/schema-migrations'
import { openDatabaseClient, readDatabaseConfig } from '../src/database/topo-cloud-database'

const config = readDatabaseConfig()
const client = openDatabaseClient(config)
try {
  const applied = await applySchemaMigrations(client)
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.')
} finally {
  client.close()
}
