/**
 * WSL reads an active slot's pid and launch facts in the same command as its liveness and
 * readiness, which are judged exactly as `probeActiveTopodReadiness` judges them.
 */
import type { TopodHostTarget } from '../../managed-server/install/topod-host-transport'
import type { TopodRemoteContext } from '../../managed-server/install/topod-remote-context'
import { readTopodRemote } from '../../managed-server/install/topod-remote-runtime-control'
import { TOPOD_PID_FILENAME } from '../../managed-server/install/topod-remote-host-support'
import { managedTopodInstallDir } from '../../managed-server/lifecycle/topod-managed-runtime-context'
import {
  activeTopodReadinessFromOutput,
  assertActiveTopodLive,
  topodActiveProbeCommand,
  topodActiveProbeSections
} from '../../managed-server/activation/topod-active-readiness'
import type { ServeReadiness } from '../../server/serve-readiness'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  TOPOD_WSL_DISTRO_GUID_ENV,
  TOPOD_WSL_HOST_ENV
} from '../../../shared/remote-runtime/serve-supervisor/topod-server-launch-env'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'

const WSL_HOST_LAUNCH = '__TOPO_WSL_HOST_LAUNCH__'
const OTHER_LAUNCH = '__TOPO_OTHER_LAUNCH__'

/**
 * How the serving topod was started: by a WSL host (it carries the marker), some other way
 * (usually an SSH host pointed at the distro, #43632), or unknown when its environment is unreadable.
 */
export type WslTopodLaunchMode = 'wsl-host' | 'other' | 'unknown'

export type WslTopodLaunchFacts = {
  mode: WslTopodLaunchMode
  /** The distro registration a WSL host's launch named; null when it named none. */
  distroGuid: string | null
}

type WslContext = TopodRemoteContext<TopodHostTarget>

function pidFile(context: WslContext, fullVersion: string): string {
  return quotePosixShell(
    joinRemotePath(context.host, managedTopodInstallDir(context, fullVersion), TOPOD_PID_FILENAME)
  )
}

function pidCommand(context: WslContext, fullVersion: string): string {
  return `cat ${pidFile(context, fullVersion)} 2>/dev/null || true`
}

/**
 * The readiness file says nothing of the launch, so read the process's own environment. An
 * unreadable or empty one (another user's process, a kernel thread) prints nothing: unknown.
 */
function launchModeCommand(context: WslContext, fullVersion: string): string {
  return (
    `topod_lp=$(cat ${pidFile(context, fullVersion)} 2>/dev/null); case "$topod_lp" in "" | *[!0-9]*) ;; ` +
    `*) topod_le=$(tr '\\0' '\\n' 2>/dev/null < "/proc/$topod_lp/environ"); ` +
    `if [ -n "$topod_le" ]; then if printf '%s\\n' "$topod_le" | ` +
    `grep -qx ${quotePosixShell(`${TOPOD_WSL_HOST_ENV}=1`)}; then echo ${WSL_HOST_LAUNCH}; ` +
    `printf '%s\\n' "$topod_le" | grep ${quotePosixShell(`^${TOPOD_WSL_DISTRO_GUID_ENV}=`)} || true; ` +
    `else echo ${OTHER_LAUNCH}; fi; fi;; esac`
  )
}

const DISTRO_GUID_LINE = new RegExp(`^${TOPOD_WSL_DISTRO_GUID_ENV}=(\\S+)`, 'm')

function parseLaunchFacts(output: string): WslTopodLaunchFacts {
  // A pid file without its newline runs the pid and the answer together.
  const mode = output.includes(WSL_HOST_LAUNCH)
    ? 'wsl-host'
    : output.includes(OTHER_LAUNCH)
      ? 'other'
      : 'unknown'
  return { mode, distroGuid: DISTRO_GUID_LINE.exec(output)?.[1]?.toLowerCase() ?? null }
}

function parsePid(output: string): number | null {
  const pid = Number.parseInt(output, 10)
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null
}

export async function readWslTopodPid(
  context: WslContext,
  fullVersion: string,
  signal?: AbortSignal
): Promise<number | null> {
  return parsePid(
    await execCommand(context.connection, pidCommand(context, fullVersion), {
      signal,
      readOnly: true
    })
  )
}

export function wslTopodActiveProbeCommand(context: WslContext, fullVersion: string): string {
  return topodActiveProbeCommand(
    context.host,
    managedTopodInstallDir(context, fullVersion),
    // One section: parsePid reads only its first number.
    `${pidCommand(context, fullVersion)}\n${launchModeCommand(context, fullVersion)}`
  )
}

export async function probeWslActiveTopod(
  context: WslContext,
  buildHash: string,
  fullVersion: string,
  signal?: AbortSignal
): Promise<{ readiness: ServeReadiness; pid: number | null; launch: WslTopodLaunchFacts }> {
  const output = await readTopodRemote(
    { conn: context.connection, host: context.host, signal },
    wslTopodActiveProbeCommand(context, fullVersion)
  )
  const [liveness = '', readiness = '', pid = ''] = topodActiveProbeSections(output, 3, fullVersion)
  const expectation = { buildHash, fullVersion }
  assertActiveTopodLive(liveness, expectation)
  return {
    readiness: activeTopodReadinessFromOutput(context.host, readiness, expectation),
    pid: parsePid(pid),
    launch: parseLaunchFacts(pid)
  }
}
