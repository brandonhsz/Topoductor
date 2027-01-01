import { join } from 'node:path'
import { BUN_AOT_UNSHIPPED_MODULES } from '../../desktop-build/bun-aot-compile.mjs'
import { BUN_AOT_TSCONFIG } from '../../desktop-build/bun-aot-typed-source.mjs'
import { TOPOD_PRODUCTION_DEFINES } from './topod-entry-build.mjs'

const TOPOD_BUN_ENTRY_POINT = 'config/scripts/topod-distribution/server-bundle/topod-bun-entry.ts'

/** `Bun.build` settings for the standalone `topod` binary; both the shipped build and `--record-order` use them. */
export function topodBunBuildConfig({
  root,
  outfile,
  cliVersion,
  enableAot,
  allowAotCodeFromDisk,
  keepFunctionSource,
  enableTrim,
  target
}) {
  return {
    entrypoints: [join(root, TOPOD_BUN_ENTRY_POINT)],
    minify: true,
    define: {
      __TOPO_CLI_VERSION__: JSON.stringify(cliVersion),
      __TOPO_BUN_AOT__: String(enableAot),
      __TOPO_TOPOD_STANDALONE__: 'true',
      // Bun aliases import.meta.env to process.env, so an undefined MODE would follow the host's environment.
      ...TOPOD_PRODUCTION_DEFINES
    },
    ...(enableAot
      ? {
          conditions: ['topo-source'],
          tsconfig: BUN_AOT_TSCONFIG,
          missingModules: BUN_AOT_UNSHIPPED_MODULES
        }
      : { external: BUN_AOT_UNSHIPPED_MODULES }),
    compile: {
      outfile,
      autoloadDotenv: false,
      autoloadBunfig: false,
      ...(enableAot
        ? {
            aot: true,
            aotAllowCodeFromDisk: allowAotCodeFromDisk,
            functionSource: keepFunctionSource,
            ...(enableTrim ? { trim: true } : {})
          }
        : {}),
      ...(target ? { target } : {})
    }
  }
}
