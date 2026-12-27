import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { isBunCompiledExecutable, resolveTopodInstallRoot } from '../host-runtime/topod-app-paths'
import {
  TOPOD_NODE_RUNTIME_MARKER_FILENAME,
  TOPOD_SERVER_TARGET_FILENAME,
  TOPOD_VERSION_FILENAME,
  topodNodeRuntimeRelativePath
} from '../../../shared/remote-runtime/topod-distribution/topod-artifacts'
import { topodStandaloneExecutable } from '../../../shared/remote-runtime/topod-distribution/topod-standalone-executable'
import { NODE_RUNTIME_PIN, nodeRuntimeAsset } from '../../../shared/node-runtime/node-runtime-pin'

export class TopodBundledRuntimeError extends Error {}

/** Null for unpackaged entries; reject torn/foreign runtime references in packaged slots. Keep in step with launcher.cjs. */
export function resolveBundledTopodRuntime(directory: string): string | null {
  const markerPath = join(directory, TOPOD_NODE_RUNTIME_MARKER_FILENAME)
  const targetPath = join(directory, TOPOD_SERVER_TARGET_FILENAME)
  const hasMarker = existsSync(markerPath)
  const hasTarget = existsSync(targetPath)
  if (!hasMarker && isBunCompiledExecutable()) {
    return join(directory, topodStandaloneExecutable(process.platform))
  }
  if (!hasMarker && !hasTarget && !existsSync(join(directory, TOPOD_VERSION_FILENAME))) {
    return null
  }
  if (!hasTarget) {
    throw new TopodBundledRuntimeError('The bundled Topo runtime target is missing')
  }
  if (!hasMarker) {
    throw new TopodBundledRuntimeError('The bundled Topo runtime reference is missing')
  }
  const target = readFileSync(targetPath, 'utf8').trim()
  // Compat targets use the same Node version built for older glibc.
  const asset = nodeRuntimeAsset(target)
  if (!asset) {
    throw new TopodBundledRuntimeError(`The bundled Topo runtime target is invalid: ${target}`)
  }
  const executableSha256 = readFileSync(markerPath, 'utf8').trim()
  // Validate the exact runtime pin: this marker becomes a path segment.
  if (executableSha256 !== asset.executableSha256) {
    throw new TopodBundledRuntimeError(
      `The bundled Topo runtime reference does not name Node ${NODE_RUNTIME_PIN.version}`
    )
  }
  const runtime = join(directory, ...topodNodeRuntimeRelativePath(target, executableSha256))
  if (!existsSync(runtime)) {
    throw new TopodBundledRuntimeError('The bundled Topo runtime is missing')
  }
  return runtime
}

export function resolveBundledTopodSlot(script = process.argv[1]): string {
  return resolveTopodInstallRoot(
    isBunCompiledExecutable(script) ? script : script && realpathSync(script)
  )
}

export function isRunningAsBundledTopodRuntime(directory: string): boolean {
  const runtime = resolveBundledTopodRuntime(directory)
  return runtime !== null && realpathSync(process.execPath) === realpathSync(runtime)
}

/** Reject substituted runtimes before opening profile state. */
export function assertTopodServerRuntime(): void {
  if (isBunCompiledExecutable()) {
    return
  }
  // Older node:sqlite builds truncate operation keys at the first NUL (nodejs/node#61954).
  const [major, minor] = process.versions.node.split('.').map(Number)
  const supported = (major === 24 && minor >= 16) || (major === 26 && minor >= 1) || major > 26
  if (!supported) {
    throw new TopodBundledRuntimeError(
      `The Topo server cannot use Node.js ${process.versions.node}. Use Node.js 24.16 or later in the 24.x line, or Node.js 26.1 or newer.`
    )
  }
  const directory = resolveBundledTopodSlot()
  const runtime = resolveBundledTopodRuntime(directory)
  if (runtime && !isRunningAsBundledTopodRuntime(directory)) {
    throw new TopodBundledRuntimeError('Start the Topo server with its bundled Node.js runtime')
  }
  if (runtime && process.versions.node !== NODE_RUNTIME_PIN.version) {
    throw new TopodBundledRuntimeError(
      `The bundled Topo runtime must be Node ${NODE_RUNTIME_PIN.version}`
    )
  }
}
