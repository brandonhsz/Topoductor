import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { bunAotSqliteLibraryPath } from '../../../../src/shared/runtime/bun-aot-sqlite-library.ts'
import { buildSqliteMacos, SQLITE_MACOS_PIN } from '../../native-build/macos/build-sqlite-macos.mjs'

/** Bun loads macOS's own SQLite, so macOS slots carry Topo's; other hosts use the one inside Bun. */
export async function stageTopodMacosSqlite({ topodBinPath, serverTarget, targetArch, binDir }) {
  const library = bunAotSqliteLibraryPath(topodBinPath)
  const prebuilt = join(binDir, serverTarget, basename(library))
  if (existsSync(prebuilt)) {
    copyFileSync(prebuilt, library)
  } else if (process.platform === 'darwin') {
    await buildSqliteMacos({ arch: targetArch, output: library })
  } else {
    throw new Error(
      `[build-topod-bun] ${basename(library)} not found for ${serverTarget}; build it on macOS with build-sqlite-macos.mjs and set TOPOD_RUST_BIN_DIR.`
    )
  }
}

/** Returns the SQLite version the compiled server loads. */
export function verifyTopodSqlite(topodBinPath, { cwd, timeout }) {
  const probe = spawnSync(topodBinPath, ['--orca-internal-child', 'sqlite-probe'], {
    cwd,
    encoding: 'utf8',
    timeout
  })
  const sqlite = probe.status === 0 ? JSON.parse(probe.stdout) : null
  if (
    sqlite?.matches !== 1 ||
    (process.platform === 'darwin' && sqlite.version !== SQLITE_MACOS_PIN.version)
  ) {
    throw new Error(
      `SQLite probe failed: status=${probe.status} stdout=${probe.stdout} stderr=${probe.stderr}`
    )
  }
  return sqlite.version
}
