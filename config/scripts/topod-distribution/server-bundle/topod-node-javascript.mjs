import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'
import {
  buildTopodEntry,
  buildTopodCli,
  buildTopodBoot,
  buildTopodLauncher,
  TOPOD_SERVER_BUILD_TARGET,
  TOPOD_BUNDLE_PLUGINS,
  TOPOD_EXTERNAL_MODULES,
  TOPOD_CHILD_ENTRY_POINTS,
  TOPOD_COMMONJS_MODULE_OPTIONS
} from './topod-entry-build.mjs'
import {
  TOPOD_CLI_ENTRY_FILENAME,
  TOPOD_CLI_PACKAGE_FILENAME,
  TOPOD_BOOT_FILENAME,
  TOPOD_LAUNCHER_FILENAME,
  TOPOD_SERVER_ENTRY_FILENAME
} from '../../../../src/shared/remote-runtime/topod-distribution/topod-artifacts.ts'
import { resolveBuildSourceCommit } from '../../build-identity/build-source-commit.mjs'

const ROOT = join(import.meta.dirname, '../../..', '..')

function buildForkedChildren(outdir) {
  return build({
    ...TOPOD_COMMONJS_MODULE_OPTIONS,
    // The runtime resolves each child by basename beside topod.js.
    entryPoints: Object.values(TOPOD_CHILD_ENTRY_POINTS).map((entry) => join(ROOT, entry)),
    entryNames: '[name]',
    bundle: true,
    platform: 'node',
    target: TOPOD_SERVER_BUILD_TARGET,
    format: 'cjs',
    outdir,
    external: TOPOD_EXTERNAL_MODULES,
    plugins: TOPOD_BUNDLE_PLUGINS,
    metafile: true,
    minify: true,
    sourcemap: false,
    define: {
      ...TOPOD_COMMONJS_MODULE_OPTIONS.define,
      'process.env.NODE_ENV': '"production"'
    },
    logLevel: 'error'
  })
}

// Check metafile original specifiers, not resolved paths, to catch bundled Electron; inspect children too or daemon fork silently fails.
function collectImporters(metafiles, matches) {
  const importers = new Set()
  for (const metafile of metafiles) {
    for (const [file, info] of Object.entries(metafile.inputs)) {
      for (const imported of info.imports ?? []) {
        if (matches(imported.original ?? imported.path)) {
          importers.add(file)
        }
      }
    }
  }
  return importers
}

export async function buildTopodNodeJavaScript(outDir) {
  const children = await buildForkedChildren(outDir)
  const result = await buildTopodEntry(join(outDir, TOPOD_SERVER_ENTRY_FILENAME))
  const cliResult = await buildTopodCli(join(outDir, TOPOD_CLI_ENTRY_FILENAME))
  const { version: cliVersion } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  // Why commit: the stamp keys one serve-supervisor snapshot per build.
  const cliPackage = {
    type: 'commonjs',
    private: true,
    version: cliVersion,
    commit: resolveBuildSourceCommit()
  }
  writeFileSync(join(outDir, TOPOD_CLI_PACKAGE_FILENAME), `${JSON.stringify(cliPackage)}\n`)
  const bootResult = await buildTopodBoot(join(outDir, TOPOD_BOOT_FILENAME))
  buildTopodLauncher(join(outDir, TOPOD_LAUNCHER_FILENAME))

  const output = Object.values(result.metafile.outputs).find(
    (o) => o.entryPoint === 'src/main/topod/main.ts'
  )
  const metafiles = [bootResult.metafile, result.metafile, cliResult.metafile, children.metafile]
  const electronImporters = collectImporters(
    metafiles,
    (specifier) => specifier === 'electron' || specifier.startsWith('electron/')
  )
  const sqliteImporters = collectImporters(metafiles, (specifier) => specifier === 'node:sqlite')
  // A bundled UMD factory keeps its relative requires, which fail beside the single-file bundle (#33592).
  const umdInputs = metafiles.flatMap((metafile) =>
    Object.keys(metafile.inputs).filter((file) => /[\\/]lib[\\/]umd[\\/]/.test(file))
  )

  const graphErrors = []
  if (electronImporters.size > 0) {
    graphErrors.push(
      `${electronImporters.size} module(s) in the bundle import electron:\n${[...electronImporters]
        .map((file) => `  - ${file}`)
        .join('\n')}`
    )
  }
  if (sqliteImporters.size > 0) {
    graphErrors.push(
      `${sqliteImporters.size} module(s) in the bundle import node:sqlite:\n${[...sqliteImporters]
        .map((file) => `  - ${file}`)
        .join('\n')}`
    )
  }
  if (umdInputs.length > 0) {
    graphErrors.push(
      `${umdInputs.length} UMD module(s) in the bundle; resolve their ESM build in TOPOD_BUNDLE_PLUGINS:\n${umdInputs
        .map((file) => `  - ${file}`)
        .join('\n')}`
    )
  }

  if (graphErrors.length) {
    throw new Error(graphErrors.join('\n'))
  }
  console.log(
    `[build-topod] JavaScript verified — ${(output.bytes / 1024 / 1024).toFixed(2)} MB, ${Object.keys(output.inputs).length} modules, zero electron and node:sqlite imports`
  )
}
