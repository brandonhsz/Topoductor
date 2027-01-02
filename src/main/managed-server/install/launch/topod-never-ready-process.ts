/** Names and stops a slot's server that never became ready, so no readiness message can vouch for its PID. POSIX hosts only. */
import { quotePosixShell } from '#shared/shell/launch/shell-argument-quoting'
import {
  joinRemotePath,
  type RemoteHostPlatform
} from '../../../ssh/remote-host/ssh-remote-platform'
import {
  assertPosixTopodHost,
  TOPOD_PID_FILENAME,
  TOPOD_READINESS_FILENAME,
  TOPOD_READINESS_MAX_BYTES,
  posixProcessAliveShellFunction
} from '../topod-remote-host-support'
import { posixSlotServerIdentityShell } from '../topod-remote-process-control'

/** A PID alone can be reused; with its start time it names one process. */
export type TopodSlotProcess = { pid: number; startedAt: string }

type SlotServer = { host: RemoteHostPlatform; remoteInstallDir: string; nodePath: string }

// Linux counts from boot, so a clock change cannot age a process there; macOS has only wall-clock times.
const STARTED_FUNCTION =
  'topod_started() { if topod_ps=$(cat "/proc/$1/stat" 2>/dev/null); then topod_ps=${topod_ps##*") "}; set -- $topod_ps; echo "${20}"; ' +
  'else set -- $(TZ=UTC0 LC_ALL=C ps -o lstart= -p "$1" 2>/dev/null); echo "$*"; fi; };'

/** Prints `<pid>`, its start time and its age (either may be empty), or nothing unless the PID file names this slot's live server. */
export function topodSlotProcessCommand(slot: SlotServer): string {
  assertPosixTopodHost(slot.host)
  const pidFile = quotePosixShell(
    joinRemotePath(slot.host, slot.remoteInstallDir, TOPOD_PID_FILENAME)
  )
  return [
    `pid=$(cat ${pidFile} 2>/dev/null);`,
    'case "$pid" in "" | 0* | 1 | *[!0-9]* ) exit 0;; esac;',
    posixSlotServerIdentityShell(slot.host, slot.remoteInstallDir, slot.nodePath),
    STARTED_FUNCTION,
    'topod_ma=$(topod_args "$pid") && topod_matches_args "$topod_ma" || exit 0;',
    'topod_s=$(topod_started "$pid"); echo "$pid"; echo "$topod_s";',
    'if read -r topod_up topod_rest 2>/dev/null < /proc/uptime; then',
    'topod_hz=$(getconf CLK_TCK 2>/dev/null) || topod_hz=100;',
    'case "$topod_s" in "" | *[!0-9]*) ;; *) echo "$((${topod_up%%.*} - topod_s / topod_hz))";; esac;',
    'else ps -o etime= -p "$pid" 2>/dev/null; fi; exit 0'
  ].join(' ')
}

export function parseTopodSlotProcess(
  output: string
): { process: TopodSlotProcess; ageSeconds: number | null } | null {
  const [pid = '', startedAt = '', age = ''] = output.split('\n').map((line) => line.trim())
  if (!/^[1-9]\d*$/u.test(pid) || !startedAt) {
    return null
  }
  // Seconds, or ps's [[days-]hours:]minutes:seconds.
  const ageSeconds = /^(?:(?:\d+-)?\d+:)?(?:\d+:)?\d+$/u.test(age)
    ? age
        .split(/[-:]/u)
        .toReversed()
        .reduce((sum, part, index) => sum + Number(part) * [1, 60, 3600, 86_400][index], 0)
    : null
  return { process: { pid: Number(pid), startedAt }, ageSeconds }
}

/** Signals only that process, and only while it still runs this slot's server, is not paused and never became ready. */
export function stopNeverReadyTopodCommand(
  slot: SlotServer,
  target: TopodSlotProcess,
  signal: 'TERM' | 'KILL',
  waitSeconds: number
): string {
  assertPosixTopodHost(slot.host)
  const readiness = quotePosixShell(
    joinRemotePath(slot.host, slot.remoteInstallDir, TOPOD_READINESS_FILENAME)
  )
  return [
    posixProcessAliveShellFunction({ refuseUnverifiable: true }),
    posixSlotServerIdentityShell(slot.host, slot.remoteInstallDir, slot.nodePath),
    STARTED_FUNCTION,
    `pid=${String(target.pid)};`,
    'topod_alive "$pid" || { echo ALREADY_EXITED; exit 0; };',
    'case "$topod_stat" in "" | [Tt]*) echo UNKNOWN; exit 0;; esac;',
    'topod_ma=$(topod_args "$pid") && topod_matches_args "$topod_ma" || { echo UNKNOWN; exit 0; };',
    `[ "$(topod_started "$pid")" = ${quotePosixShell(target.startedAt)} ] || { echo UNKNOWN; exit 0; };`,
    // Last, so a server that became ready meanwhile is never signalled.
    `if head -c ${String(TOPOD_READINESS_MAX_BYTES)} ${readiness} 2>/dev/null | grep -q topo_server_ready; then echo UNKNOWN; exit 0; fi;`,
    `kill -${signal} "$pid" 2>/dev/null || { echo SIGNAL_FAILED; exit 0; };`,
    'echo SIGNALED;',
    `topod_gone() { topod_alive "$pid" || { echo ${signal === 'KILL' ? 'KILLED' : 'STOPPED'}; exit 0; }; };`,
    `i=0; while [ "$i" -lt ${String(waitSeconds)} ]; do topod_gone; sleep 1; i=$((i + 1)); done; topod_gone;`,
    'echo STILL_RUNNING'
  ].join(' ')
}
