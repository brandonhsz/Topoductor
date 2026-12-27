import process from 'node:process'
import {
  TOPO_INTERNAL_CHILD_FLAG,
  PROVIDER_SUPERVISOR_ENTRY,
  resolveTopoInternalChildName
} from '../../../src/shared/runtime/topod-internal-child'
import { enableZodJitlessForBunAot } from '../../../src/shared/schema/lazy-zod-schema'
import { excludeReservedMemoryFromCoreDumps } from './topo-runtime-core-dump'

declare const __TOPO_DAEMON_VERSION__: string

excludeReservedMemoryFromCoreDumps()
enableZodJitlessForBunAot()

async function bootDaemon(): Promise<void> {
  if (process.argv[2] === PROVIDER_SUPERVISOR_ENTRY) {
    const { superviseProvider } =
      await import('../../../src/main/provider-process/provider-supervisor-entry')
    superviseProvider()
    return
  }
  if (process.argv[2] === '--identity') {
    // The app checks this before it installs a download.
    process.stdout.write(`${__TOPO_DAEMON_VERSION__} ${process.platform}-${process.arch}\n`)
    return
  }
  const childName = process.argv[3] ?? ''
  if (
    process.argv[2] !== TOPO_INTERNAL_CHILD_FLAG ||
    childName !== resolveTopoInternalChildName('daemon-entry')
  ) {
    process.stderr.write('topo-daemon-runtime only runs the terminal daemon\n')
    process.exit(1)
  }
  // Bun read this before JS started; terminals must not inherit it.
  delete process.env.BUN_OPTIONS
  process.argv = [process.argv[0] ?? process.execPath, process.execPath, ...process.argv.slice(4)]
  await import('../../../src/main/daemon/daemon-entry')
}

void bootDaemon().catch((error: unknown) => {
  console.error('[topo-daemon-runtime] Fatal startup error:', error)
  process.exit(1)
})
