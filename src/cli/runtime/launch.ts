import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { basename, resolve } from 'node:path'
import { spawnProcess } from '@topo/process-host'
import type { ProcessSpec } from '@topo/process-host/process-spec'
import { resolveSpawn } from '@topo/process-host/spawn-resolution'
import { isCmdInterpretedProgram } from '@topo/process-host/windows-command-line'
import { getServeUpdateHandoffPath } from '#shared/remote-runtime/serve-supervisor/serve-update-handoff'
import { serveChildIo } from './serve/startup/serve-child-io'
import {
  pinLaunchUserDataPath,
  pinServeUserDataPath,
  resolveLaunchUserDataPath
} from './profile/launch-user-data-path'
import { foregroundServeIsolatedProfileSwitches } from '#shared/app-lifecycle/launch/electron-isolated-profile-switches'
import { headlessServeOzonePlatformSwitches } from '#shared/app-lifecycle/launch/headless-serve-ozone-platform'
import { getMacAppBundlePath } from './serve/updates/mac-app-update-bundle'
import { getPlatformUserDataPath } from './profile/metadata'
import { isSameUserDataPath } from '#shared/remote-runtime/serve-supervisor/serve-user-data-path'
import {
  readServeUpdateHandoffSync,
  resumeInterruptedServeUpdate,
  superviseForegroundServe
} from './serve/updates/serve-update-supervisor'
import { RuntimeClientError } from './connection/types'
import { spawnOutsideWindowsJob } from './app-launch/windows-job-breakaway-spawn'
import { BACKGROUND_OPEN_ARG } from '#shared/app-lifecycle/launch/background-open-argv'
import {
  getExecutableAppArgs,
  resolveAppChildCwd,
  resolveAppRoot,
  resolveForegroundTopoExecutable,
  appLaunchEnv
} from './topo-app-executable'
import {
  SERVE_RUNTIME_ELECTRON,
  SERVE_RUNTIME_ENV,
  type ServeRuntimeSelection
} from '#shared/remote-runtime/serve-supervisor/topod-local-serve-selection'
import {
  loadSupervisedTopodUpdate,
  serveSelectedTopodRuntime
} from './serve/startup/serve-topod-launch'
import {
  foregroundReplacementServeArgs,
  serveOptionArgs,
  type ServeTopoAppArgs
} from '#shared/remote-runtime/serve-supervisor/topod-serve-argv'
import { waitForRecipeJson } from './serve/startup/serve-recipe-json'
import {
  preflightElectronServe,
  recordElectronServeStartupAbort
} from './serve/startup/serve-electron-preflight'
import { MacServeStartupAbortError } from './serve/startup/serve-signal-exit-diagnostic'
import { superviseServeService } from './serve/supervision/serve-supervised-service'
import { reexecThisServeUnderInitReaper } from './serve/startup/serve-pid1-init-reaper'
import { supervisedAppImageUpdate } from './serve/updates/serve-appimage-update'
import {
  relocateThisServeSupervisor,
  SERVE_SUPERVISOR_APP_ROOT_ENV
} from './serve/supervision/serve-supervisor-relocation'
import { ignoredChromiumSwitchesNote } from './serve/startup/serve-chromium-switches'
import {
  noteServeSupervisorStart,
  restartThisServeSupervisorIfReplaced
} from './serve/updates/serve-replaced-app-restart'
import {
  isSupervisedSpawnHeld,
  requestSupervisedServeStop,
  resetSupervisedServeStop
} from './serve/supervision/serve-supervised-stop'
import type { SupervisedTopodUpdate } from './serve/updates/serve-topod-update-controller'
import { openServeBundlePark } from '#shared/remote-runtime/serve-supervisor/serve-bundle-park'
import * as windowsServe from './serve/supervision/serve-windows-supervision'
import { openWindowsServeInstallPark } from './serve/supervision/serve-windows-install-park'
import {
  redactingSpawn,
  shouldRedactSupervisedStdout,
  type ServeSpawnChild
} from './serve/startup/serve-pairing-redaction'

const STARTUP_ABORT_MS = 30_000

export function launchTopoApp(): void {
  const overrideCommand = process.env.TOPO_OPEN_COMMAND
  if (typeof overrideCommand === 'string' && overrideCommand.trim().length > 0) {
    startDetached(overrideCommand, [], { detached: true, stdio: 'ignore', shell: true })
    return
  }

  // Launch on the same profile whose metadata openTopo awaits.
  const userDataPath = resolveLaunchUserDataPath()
  const overrideExecutable = process.env.TOPO_APP_EXECUTABLE
  if (typeof overrideExecutable === 'string' && overrideExecutable.trim().length > 0) {
    // The app starts in another cwd, so pin a relative path here; bare names stay PATH lookups.
    const executable =
      basename(overrideExecutable) === overrideExecutable
        ? overrideExecutable
        : resolve(overrideExecutable)
    const pinned = pinLaunchUserDataPath(
      [...getExecutableAppArgs(executable), BACKGROUND_OPEN_ARG],
      appLaunchEnv(),
      userDataPath
    )
    // Why: the app outlives the caller's terminal; a deleted worktree cwd breaks its codex/Node children.
    spawnDetached(executable, pinned.args, pinned.env, resolveAppChildCwd(userDataPath))
    return
  }

  if (process.env.ELECTRON_RUN_AS_NODE === '1') {
    if (process.platform === 'darwin') {
      const appBundlePath = getMacAppBundlePath(process.execPath)
      if (appBundlePath) {
        // Launch the macOS bundle through Launch Services to preserve its app lifecycle.
        spawnDetached('open', getMacOpenArgs(appBundlePath, userDataPath), appLaunchEnv())
        return
      }
    }

    const pinned = pinLaunchUserDataPath(
      [...getExecutableAppArgs(process.execPath), BACKGROUND_OPEN_ARG],
      appLaunchEnv(),
      userDataPath
    )
    spawnDetached(process.execPath, pinned.args, pinned.env, resolveAppChildCwd(userDataPath))
    return
  }

  throw new RuntimeClientError(
    'runtime_open_failed',
    'Could not determine how to launch Topo. Start Topo manually and try again.'
  )
}

/** Nondefault profiles need a new instance: open drops env and only new instances receive --args. -g keeps the user's app in front. */
export function getMacOpenArgs(appBundlePath: string, userDataPath: string): string[] {
  if (isSameUserDataPath(userDataPath, getPlatformUserDataPath())) {
    return ['-g', appBundlePath, '--args', BACKGROUND_OPEN_ARG]
  }
  return [
    '-g',
    '-n',
    appBundlePath,
    '--args',
    `--user-data-dir=${userDataPath}`,
    BACKGROUND_OPEN_ARG
  ]
}

function spawnDetached(
  program: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd?: string
): void {
  // .cmd/.bat shims need the cmd.exe line resolveSpawn quotes.
  if (!isCmdInterpretedProgram(program) && spawnOutsideWindowsJob(program, args, { env, cwd })) {
    return
  }
  const resolved = resolveSpawn(
    { program, args, env, cwd, detached: true, stdio: 'ignore' },
    process.platform
  )
  // windowsHide would keep the app's first window hidden.
  startDetached(resolved.file, resolved.args, { ...resolved.options, windowsHide: false })
}

function startDetached(command: string, args: readonly string[], options: SpawnOptions): void {
  const child = spawn(command, args, options)
  // Handle asynchronous spawn errors; openTopo reports startup failure via its timeout.
  child.once('error', () => {})
  child.unref()
}

export function serveTopoApp(args: ServeTopoAppArgs = {}): Promise<number> {
  // An unwritable log must not end the CLI and orphan the server it runs.
  process.stderr.on('error', () => undefined)
  // Install the PID 1 reaper before spawning so orphaned descendants are collected.
  reexecThisServeUnderInitReaper()
  if (
    args.chromiumSwitches?.length &&
    process.env[SERVE_RUNTIME_ENV] !== SERVE_RUNTIME_ELECTRON &&
    !process.env[SERVE_SUPERVISOR_APP_ROOT_ENV]
  ) {
    process.stderr.write(ignoredChromiumSwitchesNote(args.chromiumSwitches))
  }
  noteServeSupervisorStart()
  const executable = resolveForegroundTopoExecutable()
  // Runtime selection, topod, and Electron must use the same profile.
  const userDataPath = resolveLaunchUserDataPath()
  if (args.supervise) {
    const leaveWindowsService = windowsServe.joinWindowsServeService()
    // Successful relocation replaces this process and never resolves.
    return relocateThisServeSupervisor(resolveAppRoot(), userDataPath).then(async () => {
      let attempt = 0
      const appRoot = resolveAppRoot()
      const nextAttemptArgs = (): ServeTopoAppArgs => ({
        ...args,
        force: args.force === true && attempt++ === 0
      })
      const appImageUpdate = supervisedAppImageUpdate(executable, userDataPath, args.force === true)
      const topodUpdate = await loadSupervisedTopodUpdate({
        executable,
        appRoot,
        userDataPath,
        args,
        serve: (slot, onChild, appImageRelaunchTarget) =>
          serveOnce(
            executable,
            { ...nextAttemptArgs(), appImageRelaunchTarget },
            userDataPath,
            { onChild },
            slot ?? undefined
          )
      })
      return superviseServeService({
        userDataPath,
        executable,
        appRoot,
        force: args.force === true,
        park: openServeBundlePark({ executable }) ?? openWindowsServeInstallPark(),
        appImageUpdate,
        topodUpdate,
        // --force overrides the brake once; later attempts use its updated state.
        runOnce: (appImageRelaunchTarget) =>
          serveOnce(
            executable,
            { ...nextAttemptArgs(), appImageRelaunchTarget },
            userDataPath,
            windowsServe.WINDOWS_TOPOD_OWNER
          )
      }).finally(leaveWindowsService)
    })
  }
  if (
    !args.recipeJson &&
    process.platform === 'linux' &&
    process.env[SERVE_RUNTIME_ENV] !== SERVE_RUNTIME_ELECTRON
  ) {
    return serveForegroundLinuxTopod(executable, args, userDataPath)
  }
  return serveOnce(executable, args, userDataPath)
}

/** Runs foreground Linux topod with active-slot boot and update cutovers, exiting on crash or stop. */
export async function runForegroundTopodServe(
  topodUpdate: SupervisedTopodUpdate,
  onStopSignal?: (listener: () => void) => () => void
): Promise<number> {
  let stopped = false
  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP']
  resetSupervisedServeStop()
  const removeStopListener = (
    onStopSignal ??
    ((listener) => {
      signals.forEach((signal) => process.on(signal, listener))
      return () => signals.forEach((signal) => process.off(signal, listener))
    })
  )(() => {
    stopped = true
    requestSupervisedServeStop()
  })
  try {
    while (!stopped) {
      const code = await topodUpdate.runGeneration(null)
      const outcome = topodUpdate.takeOutcome()
      if (outcome === 'failed') {
        return code === 0 ? 1 : code
      }
      if (stopped || (outcome !== 'activated' && outcome !== 'again')) {
        return code
      }
    }
    return 0
  } finally {
    await topodUpdate.close()
    removeStopListener()
    resetSupervisedServeStop()
  }
}

async function serveForegroundLinuxTopod(
  executable: string,
  args: ServeTopoAppArgs,
  userDataPath: string
): Promise<number> {
  const replacementArgs = foregroundReplacementServeArgs(args)
  let attempt = 0
  const topodUpdate = await loadSupervisedTopodUpdate({
    executable,
    appRoot: resolveAppRoot(),
    userDataPath,
    // Cutover candidates must not print a stray pairing link to stdout/logs.
    args: replacementArgs,
    serve: (slot, onChild, appImageRelaunchTarget) =>
      serveOnce(
        executable,
        {
          ...(attempt++ === 0 ? args : replacementArgs),
          appImageRelaunchTarget
        },
        userDataPath,
        { onChild },
        slot ?? undefined
      )
  })
  return topodUpdate
    ? runForegroundTopodServe(topodUpdate)
    : serveOnce(executable, args, userDataPath)
}

function serveOnce(
  executable: string,
  args: ServeTopoAppArgs,
  userDataPath: string,
  ownedBy?: { onChild: (child: ChildProcess) => void },
  selectedSlot?: Extract<ServeRuntimeSelection, { kind: 'topod' }>
): Promise<number> {
  if (!selectedSlot && process.env[SERVE_RUNTIME_ENV] === SERVE_RUNTIME_ELECTRON) {
    return serveWithElectron(executable, args, userDataPath)
  }
  return serveSelectedTopodRuntime({
    executable,
    appRoot: resolveAppRoot(),
    args,
    userDataPath,
    ownedBy,
    selectedSlot,
    serveElectron: () => serveWithElectron(executable, args, userDataPath)
  })
}

function serveWithElectron(
  executable: string,
  args: ServeTopoAppArgs,
  userDataPath: string
): Promise<number> {
  const preflight = preflightElectronServe(args, userDataPath)
  if (preflight === null) {
    return spawnElectronServe(executable, args, userDataPath)
  }
  return Promise.resolve(preflight).then(
    (refusal) => refusal ?? spawnElectronServe(executable, args, userDataPath)
  )
}

function spawnElectronServe(
  executable: string,
  args: ServeTopoAppArgs,
  userDataPath: string
): Promise<number> {
  const pinned = pinServeUserDataPath(
    [...getExecutableAppArgs(executable), ...(args.chromiumSwitches ?? [])],
    appLaunchEnv(),
    userDataPath
  )
  const childArgs = pinned.args
  childArgs.push('--serve', ...serveOptionArgs(args, '--serve-'))
  // Isolated profiles need keychain bypass to avoid blocking readiness on authorization (#25453).
  childArgs.push(...foregroundServeIsolatedProfileSwitches())
  childArgs.push(...headlessServeOzonePlatformSwitches(process.platform))
  const handoffPath =
    args.recipeJson !== true && getMacAppBundlePath(executable)
      ? getServeUpdateHandoffPath(userDataPath)
      : null
  const spec: ProcessSpec = {
    program: executable,
    args: childArgs,
    detached: args.recipeJson === true,
    cwd: resolveAppChildCwd(userDataPath),
    ...serveChildIo({
      env: pinned.env,
      appImageRelaunchTarget: args.appImageRelaunchTarget ?? null,
      handoffPath,
      recipeJson: args.recipeJson === true,
      supervise: args.supervise
    })
  }
  const spawnServer: ServeSpawnChild = shouldRedactSupervisedStdout(args.supervise === true)
    ? redactingSpawn(spawnProcess)
    : spawnProcess
  // Check before every spawn after stop/park gates; overrides are not replaced by app updates.
  const spawnServeChild: ServeSpawnChild =
    handoffPath && executable === process.execPath
      ? (childSpec) => {
          restartThisServeSupervisorIfReplaced(resolveAppRoot())
          return spawnServer(childSpec)
        }
      : spawnServer
  const interruptedHandoff = handoffPath ? readServeUpdateHandoffSync(handoffPath) : null
  if (interruptedHandoff?.phase === 'install-requested') {
    // Node mode avoids NSRunningApplication registration, retaining launchd ownership during ShipIt swaps.
    return resumeInterruptedServeUpdate({
      spec,
      spawnChild: spawnServeChild,
      handoffPath: handoffPath!,
      handoff: interruptedHandoff
    })
  }
  if (isSupervisedSpawnHeld()) {
    return Promise.resolve(0)
  }
  const child = spawnServeChild(spec)
  const spawnedAt = Date.now()

  if (args.recipeJson) {
    return waitForRecipeJson(child)
  }
  return superviseForegroundServe({
    spec,
    spawnChild: spawnServeChild,
    child,
    handoffPath,
    expectedHandoff: null
  }).catch((error: unknown) => {
    // Registration aborts happen before child JS runs; record only immediate startup failures.
    if (error instanceof MacServeStartupAbortError && Date.now() - spawnedAt < STARTUP_ABORT_MS) {
      recordElectronServeStartupAbort(userDataPath, error.message)
    }
    throw error
  })
}
