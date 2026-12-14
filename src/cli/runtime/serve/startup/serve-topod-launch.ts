/** The app selects the local serve runtime; the CLI runs that selection. */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  TOPOD_VERSION,
  TOPOD_VERSION_FILENAME
} from '../../../../shared/remote-runtime/topod-distribution/topod-artifacts'
import { isBunAotExecutable } from '../../../../shared/runtime/bun-compiled-executable'
import { runProcess, spawnProcess } from '@topo/process-host'
import type { ProcessSpec } from '@topo/process-host/process-spec'
import { deleteEnvKeys } from '../../../../shared/runtime/install-sibling-require'
import {
  TOPOD_LOCAL_SERVE_SELECTION_ENTRY,
  TOPOD_LOCAL_SERVE_SELECTION_FLAGS as FLAGS,
  SERVE_RUNTIME_ENV,
  parseServeRuntimeSelection,
  type ServeRuntimeSelection
} from '../../../../shared/remote-runtime/serve-supervisor/topod-local-serve-selection'
import { waitForRecipeJson } from './serve-recipe-json'
import { superviseForegroundServe } from '../updates/serve-update-supervisor'
import { isSupervisedSpawnHeld } from '../supervision/serve-supervised-stop'
import { redactingSpawn, shouldRedactSupervisedStdout } from './serve-pairing-redaction'
import {
  topodServeArgs,
  type ServeTopoAppArgs
} from '../../../../shared/remote-runtime/serve-supervisor/topod-serve-argv'
import { TOPO_SERVE_APPIMAGE_ENV } from '../../../../shared/remote-runtime/serve-supervisor/topod-server-launch-env'
import { SPEECH_RECOGNIZER_DIR_ENV } from '../../../../shared/speech/native-recognizer/speech-recognizer-package'
import {
  TOPO_SERVE_CANDIDATE_TXN_ENV,
  TOPO_SERVE_SUPERVISOR_IPC_ENV,
  TOPOD_SUPERVISOR_IPC_VERSION
} from '../../../../shared/remote-runtime/serve-supervisor/topod-supervised-update-handoff'
import { TOPO_SERVE_SUPERVISED_ENV } from '../../../../shared/remote-runtime/serve-supervisor/serve-supervised-terminal-durability'

/** A first run may download and verify the pinned Node; bound it well past that. */
const SELECTION_TIMEOUT_MS = 10 * 60_000

export async function resolveLocalServeRuntime(
  options: {
    executable: string
    appRoot: string
    userDataPath: string
    usesMacUpdateHandoff: boolean
    env?: NodeJS.ProcessEnv
  },
  run: typeof runProcess = runProcess
): Promise<ServeRuntimeSelection> {
  // topod has no updater; keep Electron for packaged macOS update handoffs unless topod is asked for,
  // e.g. over SSH with no desktop login, where Electron cannot start.
  if (options.usesMacUpdateHandoff && (options.env ?? process.env)[SERVE_RUNTIME_ENV] !== 'topod') {
    return {
      kind: 'electron',
      reason:
        'packaged macOS serve stays on Electron so paired clients can still update it (topod has no app updater)'
    }
  }
  // A compiled Bun AOT `topod` binary cannot run BUN_BE_BUN=1 selection scripts and IS the server runtime itself.
  if (isBunAotExecutable() && options.executable === process.execPath) {
    let version = TOPOD_VERSION
    try {
      const diskVersion = readFileSync(
        join(dirname(process.execPath), TOPOD_VERSION_FILENAME),
        'utf8'
      ).trim()
      if (diskVersion) {
        version = diskVersion
      }
    } catch {
      // Fall back to compiled TOPOD_VERSION when `.version` is absent.
    }
    return { kind: 'topod', runtime: process.execPath, entry: '', version }
  }
  const entry = join(options.appRoot, 'out', 'main', `${TOPOD_LOCAL_SERVE_SELECTION_ENTRY}.js`)
  const selectionEnv: NodeJS.ProcessEnv = { ...process.env }
  deleteEnvKeys(selectionEnv, ['BUN_OPTIONS'])
  try {
    const result = await run({
      program: options.executable,
      args: [entry, FLAGS.userData, options.userDataPath, FLAGS.appRoot, options.appRoot],
      // Run from the executable's real OS directory (entry may live inside app.asar) so BUN_BE_BUN cannot autoload untrusted repo bunfig.toml/.env.
      cwd: dirname(options.executable),
      env: { ...selectionEnv, ELECTRON_RUN_AS_NODE: '1', BUN_BE_BUN: '1' },
      // Show pinned-Node download progress so first-run selection does not appear hung.
      stdio: ['ignore', 'pipe', 'inherit'],
      timeoutMs: SELECTION_TIMEOUT_MS
    })
    return (
      parseServeRuntimeSelection(result.stdout) ?? {
        kind: 'electron',
        reason: `the app did not answer which serve host to use (exit ${String(result.code)})`
      }
    )
  } catch (error) {
    return {
      kind: 'electron',
      reason: `the app could not check topod: ${error instanceof Error ? error.message : String(error)}`
    }
  }
}

/** What a supervisor that owns its child over IPC adds to the launch; absent, the launch is unchanged. */
export type TopodSupervisorOwnership = {
  /** Set for an update candidate, which serves nothing until this cutover commits. */
  candidateTransactionId?: string
}

/** A standalone selection has an empty `entry`: the compiled topod runs its embedded server. */
export function topodServeProcessSpec(
  selection: Extract<ServeRuntimeSelection, { kind: 'topod' }>,
  args: ServeTopoAppArgs,
  userDataPath: string,
  baseEnv: NodeJS.ProcessEnv,
  webClientRoot?: string,
  speechRecognizerDir?: string,
  appImagePath?: string,
  supervisor?: TopodSupervisorOwnership
): ProcessSpec {
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    // The desktop's profile: its instance lock makes the two refuse each other.
    TOPO_USER_DATA: userDataPath,
    TOPO_VERSION: selection.version,
    // Always set: a value inherited from a Topo terminal would name another install's copy.
    [SPEECH_RECOGNIZER_DIR_ENV]: speechRecognizerDir ?? '',
    [TOPO_SERVE_APPIMAGE_ENV]: appImagePath ?? '',
    // A service manager restarts this server, so it must not run terminals that die with it.
    [TOPO_SERVE_SUPERVISED_ENV]: args.supervise === true ? '1' : '',
    // The child clears both on start, so nothing it launches inherits this supervisor.
    ...(supervisor
      ? {
          [TOPO_SERVE_SUPERVISOR_IPC_ENV]: TOPOD_SUPERVISOR_IPC_VERSION,
          [TOPO_SERVE_CANDIDATE_TXN_ENV]: supervisor.candidateTransactionId ?? ''
        }
      : {})
  }
  const inherited: ProcessSpec['stdio'] =
    args.recipeJson === true ? ['ignore', 'pipe', 'inherit'] : 'inherit'
  // Inherited BUN_BE_BUN would run compiled topod as a plain interpreter; BUN_OPTIONS still runs in compiled binaries.
  deleteEnvKeys(env, ['BUN_BE_BUN', 'BUN_OPTIONS'])
  return {
    program: selection.runtime,
    args: [...(selection.entry ? [selection.entry] : []), ...topodServeArgs(args, webClientRoot)],
    detached: args.recipeJson === true,
    cwd: dirname(selection.entry || selection.runtime),
    stdio: supervisor ? ['inherit', 'inherit', 'inherit', 'ipc'] : inherited,
    env
  }
}

/** Electron serve binds every interface (`exposeNetworkByDefault`); topod does it on request. */
export function serveWithTopod(
  selection: Extract<ServeRuntimeSelection, { kind: 'topod' }>,
  args: ServeTopoAppArgs,
  userDataPath: string,
  /** The caller's environment without `ELECTRON_RUN_AS_NODE`. */
  baseEnv: NodeJS.ProcessEnv,
  /** The app's browser client; the slot does not carry one, so topod serves it from here. */
  webClientRoot?: string,
  /** topod’s slot has no speech recognizer; use the app’s copy. */
  speechRecognizerDir?: string,
  appImagePath?: string
): Promise<number> {
  const spec = topodServeProcessSpec(
    selection,
    args,
    userDataPath,
    baseEnv,
    webClientRoot,
    speechRecognizerDir,
    appImagePath
  )
  const spawnChild = shouldRedactSupervisedStdout(args.supervise === true)
    ? redactingSpawn(spawnProcess)
    : spawnProcess
  if (isSupervisedSpawnHeld()) {
    return Promise.resolve(0)
  }
  const child = spawnChild(spec)
  if (args.recipeJson) {
    return waitForRecipeJson(child)
  }
  return superviseForegroundServe({
    spec,
    spawnChild,
    child,
    handoffPath: null,
    expectedHandoff: null
  })
}
