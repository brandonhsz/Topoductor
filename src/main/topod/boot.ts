import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { TOPOD_SERVER_ENTRY_FILENAME } from '../../shared/remote-runtime/topod-distribution/topod-artifacts'
import { assertTopodServerRuntime } from './runtime-launch/topod-bundled-runtime'
import { enableTopodCompileCache } from './runtime-launch/topod-compile-cache'

declare const TOPOD_SERVER_SHA256: string

// launcher.cjs loads this on the server's own Node and reports what it throws.
assertTopodServerRuntime()
const entry = realpathSync(process.argv[1] ?? __filename)
const server = join(dirname(entry), TOPOD_SERVER_ENTRY_FILENAME)
if (createHash('sha256').update(readFileSync(server)).digest('hex') !== TOPOD_SERVER_SHA256) {
  throw new Error('The Topo server does not match its launcher')
}

async function loadServer(): Promise<void> {
  await enableTopodCompileCache(dirname(entry), TOPOD_SERVER_SHA256)
  createRequire(entry)(server)
}

void loadServer()
