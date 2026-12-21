/** `topo serve service` on Windows: a per-user logon task that runs a restart script kept outside the app. */
import { createHash } from 'node:crypto'
import { access, readdir, readFile, rm, stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import {
  isProcessAlive,
  SERVE_SUPERVISOR_HEARTBEAT_STALE_MS,
  windowsInstallLockPath
} from './serve-bundle-coordination'
import type { InstalledServeServiceUnit, ServeServiceRun } from './serve-service-unit-removal'

/** Set by the restart script; its supervisor stops once this script is deleted. */
export const WINDOWS_SERVE_SCRIPT_ENV = 'TOPO_SERVE_SERVICE_SCRIPT'
/** Matches the systemd unit's TimeoutStopSec. */
export const WINDOWS_SERVE_STOP_TIMEOUT_MS = 90_000
const STOP_POLL_MS = 500
/** SCHED_S_TASK_RUNNING: schtasks translates the status column, but never this result code. */
const TASK_RUNNING_RESULT = 0x41301

/** Sync with config/nsis/topo-installer-hooks.nsh, which removes these on uninstall. */
export function windowsServeTaskDir(localAppDataRoot: string): string {
  return win32.join(win32.dirname(windowsInstallLockPath(localAppDataRoot)), 'serve-service')
}

/** Task names are shared by every user of the PC, so even the default profile carries its hash. */
export function windowsServeTaskName(userDataPath: string): string {
  const hash = createHash('sha256').update(userDataPath.toLowerCase()).digest('hex')
  return `topo-serve-${hash.slice(0, 8)}`
}

export function windowsSystemProgram(name: string, env: NodeJS.ProcessEnv = process.env): string {
  return win32.join(env.SystemRoot || 'C:\\Windows', 'System32', name)
}

export const windowsServePidPath = (scriptPath: string): string =>
  scriptPath.replace(/\.cmd$/i, '.pid')

export const windowsServeLogPath = (scriptPath: string): string =>
  scriptPath.replace(/\.cmd$/i, '.log')

/** The live supervisor's pid. Sign-out leaves the file behind, so a stale one may name a reused pid. */
export async function readWindowsServePid(scriptPath: string): Promise<number | null> {
  try {
    const path = windowsServePidPath(scriptPath)
    const pid = Number(await readFile(path, 'utf8'))
    const fresh = Date.now() - (await stat(path)).mtimeMs < SERVE_SUPERVISOR_HEARTBEAT_STALE_MS
    return fresh && Number.isSafeInteger(pid) && pid > 0 && isProcessAlive(pid) ? pid : null
  } catch {
    return null
  }
}

export type WindowsServeTaskState =
  | { kind: 'running' }
  | { kind: 'stopped'; lastResult: number }
  | { kind: 'unknown'; detail: string }

export async function readWindowsServeTaskState(
  name: string,
  run: ServeServiceRun
): Promise<WindowsServeTaskState> {
  const result = await run(windowsSystemProgram('schtasks.exe'), [
    '/query',
    '/tn',
    name,
    '/fo',
    'csv',
    '/v',
    '/nh'
  ])
  // Host, task, next run, status, logon mode, last run, last result.
  const lastResult = /^\s*(?:"[^"]*",){6}"(-?\d+)"/m.exec(result.out)?.[1]
  if (result.code !== 0 || lastResult === undefined) {
    return { kind: 'unknown', detail: result.out.trim() || 'Task Scheduler did not answer' }
  }
  return Number(lastResult) === TASK_RUNNING_RESULT
    ? { kind: 'running' }
    : { kind: 'stopped', lastResult: Number(lastResult) }
}

/** Deleting the script ends both its loop and its supervisor; `schtasks /end` would orphan them. */
export async function stopWindowsServeTask(
  unit: Pick<InstalledServeServiceUnit, 'name' | 'unitPath'>,
  run: ServeServiceRun,
  options: { timeoutMs?: number; pollMs?: number } = {}
): Promise<'stopped' | 'timed-out'> {
  await rm(unit.unitPath, { force: true })
  const deadline = Date.now() + (options.timeoutMs ?? WINDOWS_SERVE_STOP_TIMEOUT_MS)
  while (
    (await readWindowsServePid(unit.unitPath)) !== null ||
    (await readWindowsServeTaskState(unit.name, run)).kind === 'running'
  ) {
    if (Date.now() >= deadline) {
      return 'timed-out'
    }
    await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? STOP_POLL_MS))
  }
  await rm(windowsServePidPath(unit.unitPath), { force: true })
  return 'stopped'
}

export async function listWindowsServeTasks(
  localAppDataRoot: string
): Promise<InstalledServeServiceUnit[]> {
  const dir = windowsServeTaskDir(localAppDataRoot)
  const files = await readdir(dir).catch((): string[] => [])
  return files
    .filter((file) => /^topo-serve-[0-9a-f]{8}\.cmd$/.test(file))
    .map((file) => ({
      manager: 'task-scheduler',
      name: file.slice(0, -'.cmd'.length),
      unitPath: win32.join(dir, file)
    }))
}

export async function removeWindowsServeTask(
  unit: InstalledServeServiceUnit,
  run: ServeServiceRun
): Promise<boolean> {
  const existed = await access(unit.unitPath).then(
    () => true,
    () => false
  )
  const stopped = await stopWindowsServeTask(unit, run)
  const removal = await run(windowsSystemProgram('schtasks.exe'), [
    '/delete',
    '/tn',
    unit.name,
    '/f'
  ])
  if (existed && removal.code !== 0) {
    throw new Error(
      `Could not delete the scheduled task ${unit.name}: ${removal.out.trim() || 'Task Scheduler did not answer'}`
    )
  }
  if (stopped === 'timed-out') {
    throw new Error(`Removed ${unit.name}, but its server is still stopping.`)
  }
  return existed
}
