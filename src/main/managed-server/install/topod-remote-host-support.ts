// Windows operations use the host script; only POSIX command builders use this guard.
import {
  isWindowsRemoteHost,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'

export class TopodRemoteLaunchUnsupportedError extends Error {
  readonly code = 'topod_remote_launch_unsupported_host'
  constructor(hostLabel: string) {
    super(
      `This topod command does not run on a ${hostLabel} host. The install transaction is ` +
        'host-agnostic, but this step is a POSIX command with a separate Windows path.'
    )
    this.name = 'TopodRemoteLaunchUnsupportedError'
  }
}

export function assertPosixTopodHost(host: RemoteHostPlatform): void {
  if (isWindowsRemoteHost(host)) {
    throw new TopodRemoteLaunchUnsupportedError('Windows')
  }
}

/** Candidate stdout containing readiness; bounded below even if other output follows. */
export const TOPOD_READINESS_FILENAME = '.topod-readiness'
export const TOPOD_LOG_FILENAME = 'topod.log'
// Candidate stdout is untrusted in size; never read runaway output whole.
export const TOPOD_READINESS_MAX_BYTES = 256 * 1024

export const TOPOD_PID_FILENAME = '.topod-pid'
/** Pair the PID with boot ID and node name; shared home paths cannot identify a machine. */
export const TOPOD_PID_MACHINE_FILENAME = `${TOPOD_PID_FILENAME}-machine`
/** Emit nothing without a boot ID; launch and later wait compare this identity. */
export const TOPOD_LAUNCH_MACHINE_COMMAND = 'cat /proc/sys/kernel/random/boot_id&&uname -n'

/** Windows pairs PID with creation time because PID reuse alone cannot identify the process. */
export const TOPOD_WINDOWS_PROCESS_FILENAME = '.topod-process.json'

/** ESRCH text: bash, dash and BusyBox print "No such process"; zsh and ksh print it lowercase (#34149). */
export const POSIX_NO_SUCH_PROCESS_CASE = '*[Nn]"o such process"*'

/** Export `LC_ALL=C` in a subshell so older bash updates its `kill` builtin locale (#79201). */
export function posixKillZeroErrorCapture(pidExpr: string): string {
  return `$(export LC_ALL=C; kill -0 ${pidExpr} 2>&1)`
}

/** 0 live same-UID, 1 proven absent/zombie, 2 EPERM/unverifiable (foreign UID). */
export function posixPidStateShellFunction(): string {
  return (
    `topod_pid_state() { topod_pe=${posixKillZeroErrorCapture('"$1"')} || { ` +
    `case "$topod_pe" in ${POSIX_NO_SUCH_PROCESS_CASE}) return 1;; *) return 2;; esac; }; ` +
    'topod_st=$(ps -o stat= -p "$1" 2>/dev/null) && [ -n "$topod_st" ] || ' +
    'topod_st=$(cat "/proc/$1/stat" 2>/dev/null) && topod_st=${topod_st##*") "}; ' +
    'case "$topod_st" in Z*) return 1;; esac; return 0; };'
  )
}

/** kill -0 includes zombies; ps excludes them, while missing evidence conservatively retains the process. */
export function posixProcessAliveShellFunction(
  options: { refuseUnverifiable?: boolean } = {}
): string {
  // Destructive lifecycle steps need explicit absence; permission failures cannot prove exit.
  const probe = options.refuseUnverifiable
    ? `probe_error=${posixKillZeroErrorCapture('"$1"')} || { ` +
      `case "$probe_error" in ${POSIX_NO_SUCH_PROCESS_CASE}) return 1;; ` +
      '*) echo UNKNOWN; exit 0;; esac; }; '
    : 'kill -0 "$1" 2>/dev/null || return 1; '
  return (
    `topod_alive() { ${probe}` +
    'topod_stat=$(ps -o stat= -p "$1" 2>/dev/null) && [ -n "$topod_stat" ] || ' +
    // Field 3 of /proc/<pid>/stat follows the last ")": comm itself may hold spaces or parens.
    'topod_stat=$(cat "/proc/$1/stat" 2>/dev/null) && topod_stat=${topod_stat##*") "}; ' +
    'case "$topod_stat" in Z*) return 1;; esac; return 0; };'
  )
}

/** Prints a PID's full argv: prefers `/proc` on Linux to avoid 80-col `ps` truncation, falls back to `ps -ww` on BSD/macOS. */
export function posixProcessArgsShellFunction(): string {
  return (
    'topod_args() { if [ -r "/proc/$1/cmdline" ]; then ' +
    'topod_argv=$(tr "\\000" " " 2>/dev/null < "/proc/$1/cmdline") || return 1; ' +
    // Kernel threads and zombies have no argv; their stat line still names them.
    '[ -n "$topod_argv" ] || topod_argv=$(cat "/proc/$1/stat" 2>/dev/null) || return 1; ' +
    'else topod_argv=$(ps -ww -o args= -p "$1" 2>/dev/null) && [ -n "$topod_argv" ] || return 1; fi; ' +
    'printf "%s\\n" "$topod_argv"; };'
  )
}

/** Defines `topod_reused PID`: 0 when its argv proves it does not run this slot; unreadable argv proves nothing. Needs `topod_args`. */
export function posixSlotPidReusedShellFunction(): string {
  // The probe's own shell, or the shell wrapping it, carries the slot paths in its argv; after a
  // restart either can hold the old PID. A shell elsewhere may be an older launcher's live parent.
  // Match standalone server flag `--json` so BUN_BE_BUN child workers (detached daemon/CLI) never mimic server liveness.
  return (
    'topod_reused() { { [ "$1" = "$$" ] || [ "$1" = "$PPID" ]; } && return 0; ' +
    'args=$(topod_args "$1") && [ -n "$args" ] && ' +
    'case "$args" in *"$topod_launcher"* | *"$topod_server"* | *"$topod_standalone --json"*) return 1;; *) return 0;; esac; };'
  )
}
