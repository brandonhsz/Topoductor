/** Share topod's profile lock to prevent concurrent desktop/serve writers; Electron's own instance lock cannot fence plain Node. */
import {
  ownProfileIndexInThisProcess,
  releaseProfileIndexInThisProcess
} from '../../topo-profiles/profile-index-store'
import { acquireTopodInstanceLock } from '../../topod/instance-lock/topod-instance-lock'
import type { TopodInstanceLock } from '../../topod/instance-lock/topod-instance-lock-hold'
import { TopodInstanceLockError } from '../../topod/instance-lock/topod-data-root-privacy'
import {
  writeStartupDiagnosticLine,
  type StartupDiagnosticSink
} from '../../diagnostics/startup-diagnostics'

export type DesktopProfileLockResult =
  | { state: 'acquired'; lock: TopodInstanceLock }
  | { state: 'held'; message: string }
  /** Unrelated lock failures preserve legacy desktop startup. */
  | { state: 'unavailable' }

let telemetryLockOwnerPath: string | null = null
export const isDesktopProfileTelemetryOwner = (): boolean => telemetryLockOwnerPath !== null
export function setDesktopProfileTelemetryOwner(userDataPath: string | null): void {
  telemetryLockOwnerPath = userDataPath
}

export function acquireDesktopProfileInstanceLock(
  userDataPath: string,
  acquire: typeof acquireTopodInstanceLock = acquireTopodInstanceLock,
  write?: StartupDiagnosticSink
): DesktopProfileLockResult {
  try {
    const lock = acquire(userDataPath, {
      role: 'desktop',
      onExclusivityLost: () => {
        if (telemetryLockOwnerPath === userDataPath) {
          telemetryLockOwnerPath = null
        }
        releaseProfileIndexInThisProcess()
      }
    })
    // Best effort: a lock left by a dead pid is reclaimed on the next start anyway.
    process.once('exit', () => lock.release())
    ownProfileIndexInThisProcess(userDataPath)
    return { state: 'acquired', lock }
  } catch (error) {
    // A holder this machine cannot judge may still be running: refusing keeps one writer.
    if (
      error instanceof TopodInstanceLockError &&
      (error.code === 'topod_instance_lock_held' ||
        error.code === 'topod_instance_lock_holder_unverifiable')
    ) {
      writeStartupDiagnosticLine(`[single-instance] ${error.message}`, write)
      return { state: 'held', message: error.message }
    }
    // Only live or unverifiable holders block startup; unrelated acquisition errors preserve legacy behavior.
    console.warn('[single-instance] Could not take the shared profile lock:', error)
    return { state: 'unavailable' }
  }
}
