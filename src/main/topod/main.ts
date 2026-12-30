import { bootstrapHostProcess } from '../pty/host-env/host-process-bootstrap'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import process from 'node:process'
import {
  TOPOD_VERSION,
  TOPOD_VERSION_FILENAME
} from '../../shared/remote-runtime/topod-distribution/topod-artifacts'
import { installSiblingDir } from '../../shared/runtime/install-sibling-require'
import { resolveTopodExitCode } from './serve-startup/topod-exit-code'
import {
  TOPOD_PROFILE_PREFLIGHT_FLAG,
  TOPOD_STARTUP_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/topod-distribution/topod-profile-preflight'
import {
  formatTopodNativePreflightReport,
  TOPOD_NATIVE_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/topod-distribution/topod-native-preflight-report'
import {
  TOPOD_CANCEL_MANAGED_STOP_FLAG,
  TOPOD_COMPLETE_MANAGED_STOP_FLAG
} from '../../shared/remote-runtime/topod-lifecycle/topod-stop-request'
import {
  TOPOD_WINDOWS_BREAKAWAY_CONTRACT,
  WINDOWS_BREAKAWAY_LAUNCH_FLAG
} from '../../shared/remote-runtime/topod-lifecycle/windows-breakaway-launch'
import { parseArgs } from './serve-startup/topod-command-arguments'
import { TOPOD_RECLAIM_STALE_LOCK_FLAG } from '../../shared/remote-runtime/topod-lifecycle/topod-stale-lock-reclaim'
import { installFatalSignalListenerGuard } from '../crash-reporting/fatal-signal-listener-guard'
import { TOPOD_STARTUP_FAILURE_PREFIX } from '../../shared/remote-runtime/topod-lifecycle/topod-startup-failure'

function bootstrapTopodHostProcess(): void {
  // Claim malloc tunables and clear inherited pane/agent identity before any mode can spawn.
  bootstrapHostProcess('topod-main')
}

// A fatal V8 trap must crash, never spin on a JS fault-signal listener.
installFatalSignalListenerGuard()
bootstrapTopodHostProcess()

function failStartup(error: unknown): void {
  console.error(TOPOD_STARTUP_FAILURE_PREFIX, error)
  // Distinguish configuration refusals so supervisors cannot restart-spin on them.
  process.exit(resolveTopodExitCode(error))
}

// A resolved plain-Node module graph proves the build guard; skip probes, ports and data-root locks.
if (process.argv.includes('--topod-smoke-load-check')) {
  // Activation and one-shot modes load lazily; load them here so the guard still covers their graph.
  void Promise.all([loadServeModules(), import('./runtime-launch/windows-breakaway-launcher')])
    .then(() => import('../backend/core-runtime-activation'))
    .then(() => process.exit(0), failStartup)
} else if (process.argv[2] === '--topod-structured-provider-load-check') {
  // One-shot launch and stop commands must skip server startup and preflights.
  void import('./native-runtime/topod-structured-provider-smoke')
    .then(({ smokeLoadTopodStructuredProviders }) => smokeLoadTopodStructuredProviders())
    .then(() => process.exit(0))
    .catch(failStartup)
} else if (process.argv[2] === WINDOWS_BREAKAWAY_LAUNCH_FLAG) {
  void import('./runtime-launch/windows-breakaway-launcher').then(
    ({ runWindowsBreakawayLaunchIfRequested }) =>
      runWindowsBreakawayLaunchIfRequested(TOPOD_WINDOWS_BREAKAWAY_CONTRACT, process.argv),
    failStartup
  )
} else if (
  process.argv[2] === TOPOD_COMPLETE_MANAGED_STOP_FLAG ||
  process.argv[2] === TOPOD_CANCEL_MANAGED_STOP_FLAG
) {
  void import('./host-lifecycle/managed-stop/topod-managed-stop-command').then(
    ({ runTopodManagedStopCommandAndExit }) =>
      runTopodManagedStopCommandAndExit(process.argv.slice(2))
  )
} else if (process.argv[2] === TOPOD_RECLAIM_STALE_LOCK_FLAG) {
  void import('./instance-lock/topod-stale-lock-reclaim').then(
    ({ runTopodStaleLockReclaimCommandAndExit }) =>
      runTopodStaleLockReclaimCommandAndExit(process.argv.slice(2))
  )
} else {
  startTopodProcess()
}

async function readTopodCliVersion(): Promise<string> {
  try {
    const raw = (
      await readFile(join(installSiblingDir(dirname(__filename)), TOPOD_VERSION_FILENAME), 'utf8')
    ).trim()
    if (raw) {
      return raw
    }
  } catch {
    // Fall back to the compiled version constant when `.version` is absent (dev runs).
  }
  return TOPOD_VERSION
}

function loadServeModules() {
  return Promise.all([
    import('./runtime-launch/topod-bundled-runtime'),
    import('../server/serve-stdout-boundary'),
    import('./runtime-launch/topod-profile-preflight'),
    import('../providers/pty/node-pty-load-failure'),
    import('../pty/rust-pty-host/rust-pty-binary-path'),
    import('./native-runtime/topod-native-preflight'),
    import('./serve-startup/topod-command-startup'),
    import('../memory/idle-malloc-trim'),
    import('../crash-reporting/stdio-write-error-sink')
  ])
}

function startTopodProcess(): void {
  try {
    const argv = process.argv.slice(2)
    if ((argv.includes('--version') || argv.includes('-v')) && parseArgs(argv).version) {
      void readTopodCliVersion().then((version) => {
        process.stdout.write(`${version}\n`)
        process.exit(0)
      }, failStartup)
      return
    }
    if ((argv.includes('--help') || argv.includes('-h')) && parseArgs(argv).help) {
      void import('./serve-startup/topod-command-startup')
        .then(({ main }) => main(argv))
        .catch(failStartup)
      return
    }
    const flag = process.argv[2]
    if (flag === TOPOD_NATIVE_PREFLIGHT_FLAG && process.argv.length === 3) {
      void Promise.all([
        import('./runtime-launch/topod-bundled-runtime'),
        import('./native-runtime/topod-native-preflight')
      ])
        .then(async ([{ assertTopodServerRuntime }, { evaluateTopodNativePreflightReport }]) => {
          assertTopodServerRuntime()
          const { status, reason } = await evaluateTopodNativePreflightReport()
          const report = formatTopodNativePreflightReport(status, reason)
          process.stdout.write(`${report}\n`, () => process.exit(0))
        })
        .catch(failStartup)
    } else if (
      (flag === TOPOD_STARTUP_PREFLIGHT_FLAG && process.argv.length === 4) ||
      (flag === TOPOD_PROFILE_PREFLIGHT_FLAG &&
        (process.argv.length === 4 || process.argv.length === 5))
    ) {
      void Promise.all([
        import('./runtime-launch/topod-bundled-runtime'),
        import('./runtime-launch/topod-profile-preflight')
      ])
        .then(async ([{ assertTopodServerRuntime }, { runTopodProfilePreflight }]) => {
          assertTopodServerRuntime()
          await runTopodProfilePreflight(process.argv[3], {
            nativeFeatures: flag === TOPOD_PROFILE_PREFLIGHT_FLAG,
            servedUserDataPath: process.argv[4]
          })
          // The owner reads EOF; lingering native handles must not keep this probe alive.
          process.stdout.write('', () => process.exit(0))
        })
        .catch(failStartup)
    } else {
      void loadServeModules()
        .then(
          async ([
            { assertTopodServerRuntime },
            { reserveServeStdoutForReadiness },
            {
              confirmBundledTopodStartupQualified,
              discardBundledTopodStartupQualification,
              forgetBundledTopodStartupQualification,
              preflightBundledTopodStartup
            },
            { onNodePtyLoadFailure },
            { probeRustPtyHostReadiness },
            { runTopodNativePreflightVerdict },
            { main },
            { startIdleMallocTrim },
            { installStdioWriteErrorSink }
          ]) => {
            // A full log volume must not stop the server; a failed readiness write still does.
            installStdioWriteErrorSink()
            assertTopodServerRuntime()
            // Stdout is the readiness API; send incidental diagnostics to stderr.
            reserveServeStdoutForReadiness()
            const qualified = await preflightBundledTopodStartup()
            onNodePtyLoadFailure(() => void discardBundledTopodStartupQualification())
            // Probe before deferred node-pty loading can crash this process; skip when a slot already
            // qualified on this unchanged host or the Rust topo-terminal-host binary passes its probe.
            const rustPtyHost = qualified ? 'ready' : await probeRustPtyHostReadiness()
            if (
              runTopodNativePreflightVerdict({
                qualified: rustPtyHost === 'ready',
                rustPtyHost
              }) !== 'ok'
            ) {
              forgetBundledTopodStartupQualification()
            }
            await main()
            await confirmBundledTopodStartupQualified()
            startIdleMallocTrim()
          }
        )
        .catch(failStartup)
    }
  } catch (error) {
    failStartup(error)
  }
}
