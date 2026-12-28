import { spawnSync } from 'node:child_process'
import process from 'node:process'
import { batchPaths } from '../../ci/main-push-lint/oxlint-batches.mjs'
import { threadArguments } from '../../tool-invocation/few-files-threads.mjs'
import { resolveOxlintInvocation } from '../../tool-invocation/oxlint-cli-invocation.mjs'

function parseOxlintOutput(stdout, label) {
  const start = stdout.indexOf('{')
  const end = stdout.lastIndexOf('}')
  if (start === -1 || end === -1) {
    throw new Error(`${label} did not return Oxlint JSON output.`)
  }
  return JSON.parse(stdout.slice(start, end + 1))
}

/** Runs one Oxlint scan as JSON over explicit files and returns its diagnostics. */
export function runOxlintScan(root, scan, files, cwd = root, env = process.env) {
  // Batches keep each argv under the OS limit (E2BIG) when a re-sync changes tens of thousands of files.
  const batches = batchPaths(files)
  if (batches.length > 1) {
    return batches.flatMap((batch) => runOxlintScan(root, scan, batch, cwd, env))
  }
  const { command, prefixArgs } = resolveOxlintInvocation(root)
  const result = spawnSync(
    command,
    [...prefixArgs, ...scan.args, ...threadArguments(files.length), '--format', 'json', ...files],
    { cwd, env, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, windowsHide: true }
  )
  if (result.error) {
    throw result.error
  }
  if (!result.stdout.trim()) {
    process.stderr.write(result.stderr)
    throw new Error(`${scan.label} failed before producing diagnostics.`)
  }
  return parseOxlintOutput(result.stdout, scan.label).diagnostics ?? []
}
