#!/usr/bin/env node
// Builds one topod package for a server target and, for the build host's own target, places the
// pinned Node it references at `<out>/../runtimes/node-<sha256>/` (design D2).
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  NODE_RUNTIME_ASSETS,
  NODE_RUNTIME_PIN,
  SERVER_TARGETS
} from '../../../../src/shared/node-runtime/node-runtime-pin.ts'
import { topodNodeRuntimeRelativePath } from '../../../../src/shared/remote-runtime/topod-distribution/topod-artifacts.ts'
import { TOPOD_PREBUILDS_DIR } from './build-topod-prebuilds.mjs'
import { findSlotProblems, readManifest } from './topod-prebuild-slot-contents.mjs'
import { ensurePinnedNodeExecutable } from './pinned-node-downloads.mjs'
import { runProcess, runProcessSync } from '@topo/process-host'
import { currentTarget } from './server-build-target.mjs'

const root = resolve(import.meta.dirname, '../../../..')

function argument(name) {
  const index = process.argv.indexOf(name)
  return index === -1 ? null : process.argv[index + 1]
}

/** Where a package in `outputDir` finds its runtime; mirrors the host store's layout. */
export function packagedNodeRuntimePath(outputDir, target) {
  return join(
    outputDir,
    ...topodNodeRuntimeRelativePath(target, NODE_RUNTIME_ASSETS[target].executableSha256)
  )
}

async function placeRuntime(outputDir, target) {
  const source = await ensurePinnedNodeExecutable({ target })
  const destination = packagedNodeRuntimePath(outputDir, target)
  mkdirSync(dirname(destination), { recursive: true })
  if (resolve(source) !== resolve(destination)) {
    rmSync(destination, { force: true })
    copyFileSync(source, destination)
  }
  if (!target.startsWith('win32-')) {
    chmodSync(destination, 0o755)
  }
  const version = runProcessSync({ program: destination, args: ['--version'] })
  if (version.code !== 0 || version.stdout.trim() !== `v${NODE_RUNTIME_PIN.version}`) {
    throw new Error(
      `Expected Node v${NODE_RUNTIME_PIN.version} at ${destination}, got ${version.stdout.trim() || version.stderr.trim()}`
    )
  }
  return destination
}

/** A missing host slot is built here, so `pnpm build:topod` needs no separate prebuild step. */
function ensurePrebuildSlot(target, isCurrent) {
  if (findSlotProblems(readManifest(TOPOD_PREBUILDS_DIR), TOPOD_PREBUILDS_DIR, [target]).length) {
    if (!isCurrent) {
      throw new Error(
        `No verified node-pty prebuild for ${target} in ${TOPOD_PREBUILDS_DIR}; build it on a ${target} runner`
      )
    }
    const result = runProcessSync({
      program: process.execPath,
      args: [
        '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
        join(root, 'config/scripts/topod-distribution/prebuilds/build-topod-prebuilds.mjs'),
        `--slot=${target}`
      ],
      cwd: root,
      stdio: 'inherit',
      timeoutMs: null
    })
    if (result.code !== 0) {
      throw new Error(`node-pty prebuild for ${target} failed with exit ${result.code}`)
    }
  }
}

export async function buildTopodNode({ target, outputDir, sharedJavaScript, env = process.env }) {
  if (!SERVER_TARGETS.includes(target)) {
    throw new Error(`Unsupported server target: ${target}`)
  }
  const isCurrent = target === currentTarget()
  ensurePrebuildSlot(target, isCurrent)
  const runtimePath = isCurrent ? await placeRuntime(outputDir, target) : null
  const result = await runProcess({
    program: process.execPath,
    args: [
      '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
      join(root, 'config/scripts/topod-distribution/server-bundle/build-topod.mjs')
    ],
    cwd: root,
    env: {
      ...env,
      TOPOD_TEMPLATE_JAVASCRIPT: sharedJavaScript ?? '',
      TOPOD_BUILD_TARGET: target,
      TOPOD_OUT_DIR: outputDir,
      TOPOD_PREBUILDS_DIR: TOPOD_PREBUILDS_DIR,
      ...(runtimePath ? { TOPOD_NODE_RUNTIME_PATH: runtimePath } : {})
    },
    stdio: 'inherit',
    timeoutMs: null
  })
  if (result.code !== 0) {
    throw new Error(`topod ${target} package build failed with exit ${result.code ?? 'unknown'}`)
  }
  if (runtimePath && !existsSync(runtimePath)) {
    throw new Error(`build-topod removed the runtime at ${runtimePath}`)
  }
}

if (process.argv[1]?.endsWith('build-topod-node.mjs')) {
  await buildTopodNode({
    target: argument('--target') ?? currentTarget(),
    outputDir: resolve(argument('--out-dir') ?? join(root, 'out', 'topod'))
  })
}
