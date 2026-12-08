import { startTopod } from '../host-runtime/topod-entry'
import process from 'node:process'
import { resolveTopodInstallRoot } from '../host-runtime/topod-app-paths'
import { TOPOD_USAGE, parseArgs } from './topod-command-arguments'
import {
  installTopodShutdownSignals,
  type TopodShutdownTrigger
} from '../host-lifecycle/topod-lifecycle'
import { installTopodProcessErrorGuards } from '../host-lifecycle/topod-process-error-guards'
import { installTopodStopRequestListeners } from '../host-lifecycle/managed-stop/topod-stop-request-listener'
import { prepareTopodManagedStop } from '../host-lifecycle/managed-stop/topod-managed-stop-admission'
import { TOPOD_MANAGED_STOP_PREPARE_DEADLINE_MS } from '../host-lifecycle/managed-stop/topod-stop-deadlines'
import { stopTopodAfterStartup } from '../host-lifecycle/topod-stop-after-startup'
import { takeTopodSupervisorChannel } from '../host-lifecycle/topod-supervisor-channel'
import { bindTopodIdleShutdown } from '../host-lifecycle/idle-exit/topod-managed-idle-exit-host'

export type TopodLaunch = {
  /** A supervisor that performs cutovers holds this server's IPC channel. */
  supervisorOwned: boolean
  installRoot: string
  getShutdownTrigger: () => TopodShutdownTrigger | null
}

let beforeStart: ((launch: TopodLaunch) => Promise<unknown>) | null = null

/**
 * Runs once before the runtime starts, so RPC never serves without it. Nothing registers one in
 * production: the server entry must not reach the updater's code until it is enabled.
 */
export function setTopodBeforeStartHook(hook: typeof beforeStart): void {
  beforeStart = hook
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const options = parseArgs(argv)
  if (options.help) {
    console.log(TOPOD_USAGE)
    return
  }
  // A supervised child must be stoppable by its supervisor before it can take the profile.
  const supervisor = takeTopodSupervisorChannel()
  if (supervisor.owned && !process.connected) {
    console.error('topod: the supervisor is already gone; not starting')
    process.exit(1)
  }
  await supervisor.armed().catch((error: unknown) => {
    console.error(`topod: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
  const installRoot = resolveTopodInstallRoot()
  let shutdownTrigger: TopodShutdownTrigger | null = null
  await beforeStart?.({
    supervisorOwned: supervisor.owned,
    installRoot,
    getShutdownTrigger: () => shutdownTrigger
  }).catch((error: unknown) => {
    console.warn('[topod] A launch hook failed; starting without it', error)
  })
  // Fire-and-forget startup work can reject before its first await completes.
  installTopodProcessErrorGuards(() => shutdownTrigger)
  const startup = startTopod(options)
  const requestShutdown = installTopodShutdownSignals(() => stopTopodAfterStartup(startup))
  shutdownTrigger = requestShutdown
  const handle = await startup
  // Stop requests must name the runtime/instance established by startup.
  installTopodStopRequestListeners(
    (managedStop) =>
      requestShutdown(
        'stop request',
        undefined,
        0,
        managedStop
          ? {
              run: (signal) =>
                prepareTopodManagedStop(managedStop, undefined, undefined, undefined, signal),
              deadlineMs: TOPOD_MANAGED_STOP_PREPARE_DEADLINE_MS
            }
          : undefined
      ),
    {
      installRoot,
      managedStop: handle.managedStop
    }
  )
  bindTopodIdleShutdown(requestShutdown)
}
