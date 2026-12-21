/** Holds a supervised server while the NSIS installer replaces the app it runs from. */
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import {
  decideWindowsInstallLockHold,
  isProcessAlive,
  parseWindowsInstallLockPid,
  windowsInstallLockPath,
  windowsLocalAppDataRoot
} from '../../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'
import type { ServeBundlePark } from '../../../../shared/remote-runtime/serve-supervisor/serve-bundle-park'

function readInstallLock(path: string): { pid: number; mtimeMs: number } | null {
  try {
    const pid = parseWindowsInstallLockPid(readFileSync(path, 'utf8'))
    return pid === null ? null : { pid, mtimeMs: statSync(path).mtimeMs }
  } catch {
    return null
  }
}

/** NSIS neither lists supervisors nor waits for acknowledgements; only the hold applies. */
export function openWindowsServeInstallPark(
  input: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; now?: () => number } = {}
): ServeBundlePark | null {
  if ((input.platform ?? process.platform) !== 'win32') {
    return null
  }
  const lockPath = windowsInstallLockPath(windowsLocalAppDataRoot(homedir(), input.env))
  const now = input.now ?? Date.now
  return {
    exitForInstall: true,
    heartbeat: () => {},
    unregister: () => {},
    pendingPark: () => null,
    ack: () => {},
    holds: () => {
      const lock = readInstallLock(lockPath)
      return (
        decideWindowsInstallLockHold(lock, {
          now: now(),
          installerAlive: lock ? isProcessAlive(lock.pid) : false
        }) === 'hold'
      )
    }
  }
}
