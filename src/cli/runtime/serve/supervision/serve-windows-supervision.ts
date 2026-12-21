/** How a Windows supervisor is asked to stop, and how it stops its server, without Unix signals. */
import type { ChildProcess } from 'node:child_process'
import {
  TOPO_SERVE_SUPERVISOR_IPC_ENV,
  TOPOD_SUPERVISOR_IPC_VERSION
} from '../../../../shared/remote-runtime/serve-supervisor/topod-supervised-update-handoff'
import { openSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { SERVE_SUPERVISOR_HEARTBEAT_MS } from '../../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'
import {
  windowsServeLogPath,
  windowsServePidPath,
  WINDOWS_SERVE_SCRIPT_ENV
} from '../../../../shared/remote-runtime/serve-supervisor/windows-serve-task'

const SCRIPT_POLL_MS = 1_000
const LOG_ROTATE_BYTES = 10 * 1024 * 1024

type WriteDone = (error?: Error | null) => void

let serviceLogFd: number | null = null

/** Where a supervised server's stderr goes; libuv cannot replace this process's own stdio on Windows. */
export function windowsServiceStderr(): number | 'inherit' {
  return serviceLogFd ?? 'inherit'
}

/** Node opens files shared, so terminals that inherit this log never block its next writer. */
function writeOutputToServiceLog(logPath: string): void {
  try {
    if (statSync(logPath).size > LOG_ROTATE_BYTES) {
      renameSync(logPath, `${logPath}.old`)
    }
  } catch {
    // No log yet, or it keeps growing until the next start.
  }
  try {
    const fd = openSync(logPath, 'a')
    const write = (
      chunk: string | Uint8Array,
      encodingOrDone?: BufferEncoding | WriteDone,
      done?: WriteDone
    ): boolean => {
      try {
        writeSync(fd, typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
      } catch {
        // A full disk must not stop the server.
      }
      const finished = typeof encodingOrDone === 'function' ? encodingOrDone : done
      finished?.()
      return true
    }
    process.stdout.write = write
    process.stderr.write = write
    serviceLogFd = fd
  } catch {
    // A server without a log is better than no server.
  }
}

function isMissing(path: string): boolean {
  try {
    statSync(path)
    return false
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT'
  }
}

/** Under the service script: log to its file and, since Windows has no SIGTERM to send, let a deleted script
 * stand in for one until something handles it. */
export function joinWindowsServeService(
  env: NodeJS.ProcessEnv = process.env,
  requestStop: () => boolean = () => process.emit('SIGTERM')
): () => void {
  const script = env[WINDOWS_SERVE_SCRIPT_ENV]
  delete env[WINDOWS_SERVE_SCRIPT_ENV]
  if (!script) {
    return () => undefined
  }
  writeOutputToServiceLog(windowsServeLogPath(script))
  const pidPath = windowsServePidPath(script)
  let stopping = false
  let beatAt = 0
  const beat = (): void => {
    if (Date.now() - beatAt < SERVE_SUPERVISOR_HEARTBEAT_MS) {
      return
    }
    beatAt = Date.now()
    try {
      writeFileSync(pidPath, String(process.pid))
    } catch {
      // Only status loses the pid.
    }
  }
  beat()
  const timer = setInterval(() => {
    beat()
    if (!stopping && isMissing(script)) {
      stopping = requestStop()
    }
  }, SCRIPT_POLL_MS)
  timer.unref()
  return () => {
    clearInterval(timer)
    rmSync(pidPath, { force: true })
  }
}

// Closing this IPC channel stops the server cleanly.
export const WINDOWS_TOPOD_OWNER: { onChild: (child: ChildProcess) => void } | undefined =
  process.platform === 'win32' ? { onChild: () => undefined } : undefined

export function windowsStopChannelEnv(supervise: boolean | undefined): NodeJS.ProcessEnv | null {
  return supervise && process.platform === 'win32'
    ? { [TOPO_SERVE_SUPERVISOR_IPC_ENV]: TOPOD_SUPERVISOR_IPC_VERSION }
    : null
}
