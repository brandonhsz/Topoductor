// Writes the self-hosted server's settings with fresh signing and sealing keys, never printing values.
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'

const [, , outFile, publicUrl] = process.argv
if (!outFile || !publicUrl?.startsWith('https://')) {
  throw new Error('Usage: node write-production-env.mjs <new file> https://<public host>')
}

function required(name) {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`Set ${name} in the environment`)
  }
  return value
}

const relayKey = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ format: 'pem', type: 'pkcs8' })
  .trim()
const settings = {
  NODE_ENV: 'production',
  NEXT_TELEMETRY_DISABLED: '1',
  TURSO_DATABASE_URL: required('TURSO_DATABASE_URL'),
  TURSO_AUTH_TOKEN: required('TURSO_AUTH_TOKEN'),
  TOPO_CLOUD_PUBLIC_URL: new URL(publicUrl).origin,
  TOPO_CLOUD_SECRET_KEY: randomBytes(32).toString('base64'),
  TOPO_RELAY_SIGNING_KEY: relayKey.replaceAll('\n', '\\n'),
  TOPO_PUSH_VAPID_PUBLIC_KEY: required('TOPO_PUSH_VAPID_PUBLIC_KEY')
}
const lines = Object.entries(settings).map(([name, value]) => `${name}='${value}'`)
// wx: replacing the file would orphan everything sealed with the old key.
writeFileSync(outFile, `${lines.join('\n')}\n`, { flag: 'wx', mode: 0o600 })
console.log(`Wrote ${Object.keys(settings).join(', ')}`)
