import process from 'node:process'
import {
  isTopoInternalChildName,
  TOPO_INTERNAL_CHILD_FLAG,
  PROVIDER_SUPERVISOR_ENTRY
} from '../../../../src/shared/runtime/topod-internal-child'
import { enableZodJitlessForBunAot } from '../../../../src/shared/schema/lazy-zod-schema'
import { excludeReservedMemoryFromCoreDumps } from '../../desktop-build/topo-runtime-core-dump'
import { loadBundledSqlite, probeSqlite } from '../../desktop-build/topo-runtime-sqlite'

excludeReservedMemoryFromCoreDumps()

declare const __TOPO_BUN_AOT__: boolean | undefined
if (typeof __TOPO_BUN_AOT__ === 'boolean' && __TOPO_BUN_AOT__) {
  enableZodJitlessForBunAot()
}

async function bootTopodBunBinary(): Promise<void> {
  if (process.argv[2] === PROVIDER_SUPERVISOR_ENTRY) {
    const { superviseProvider } =
      await import('../../../../src/main/provider-process/provider-supervisor-entry')
    await superviseProvider()
    return
  }
  if (process.argv[2] === TOPO_INTERNAL_CHILD_FLAG) {
    const childName = process.argv[3] ?? ''
    const remainingArgs = process.argv.slice(4)
    if (childName === 'sqlite-probe') {
      loadBundledSqlite()
      process.stdout.write(`${probeSqlite()}\n`)
      return
    }
    if (!isTopoInternalChildName(childName)) {
      process.stderr.write(`Unknown internal Topo child target: ${childName}\n`)
      process.exit(1)
    }
    if (childName === 'cli') {
      try {
        loadBundledSqlite()
      } catch {
        // Most commands never open a database; Bun reports the failed library to any that does.
      }
      process.argv = [process.argv[0] ?? process.execPath, process.execPath, ...remainingArgs]
      const cliCwd =
        typeof process.env.TOPO_CLI_CWD === 'string' && process.env.TOPO_CLI_CWD.length > 0
          ? process.env.TOPO_CLI_CWD
          : process.cwd()
      if (remainingArgs[0] === 'mcp' && remainingArgs[1] === 'stdio-bridge') {
        const { main } = await import('../../../../src/cli/index')
        await main(remainingArgs, cliCwd)
      } else {
        await import('../../../../src/cli/runtime/app-launch/packaged-cli-interpreter')
        const { runCliExecutable } = await import('../../../../src/cli/cli-main')
        await runCliExecutable(remainingArgs, cliCwd)
      }
      return
    }
    // Bun reads BUN_OPTIONS before JS starts; clear our internal --smol marker on non-CLI internal children only.
    if (process.env.BUN_OPTIONS === '--smol') {
      delete process.env.BUN_OPTIONS
    }
    loadBundledSqlite()
    const { dispatchTopodInternalMainChild } = await import('./topod-internal-child-dispatch')
    await dispatchTopodInternalMainChild(childName, remainingArgs)
    return
  }

  loadBundledSqlite()
  await import('../../../../src/main/topod/main')
}

void bootTopodBunBinary().catch((error: unknown) => {
  console.error('[topod-bun] Fatal startup error:', error)
  process.exit(1)
})
