import { randomUUID } from 'node:crypto'
import { TOPOD_NODE_RUNTIME_IDENTITY } from '../../../shared/remote-runtime/topod-distribution/topod-node-runtime-identity'
import { TOPOD_NODE_RUNTIME_MARKER_FILENAME } from '../../../shared/remote-runtime/topod-distribution/topod-artifacts'
import { TOPOD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/topod-distribution/topod-standalone-executable'
import {
  TOPOD_PROFILE_PREFLIGHT_FLAG,
  TOPOD_PROFILE_PREFLIGHT_TIMEOUT_MS,
  TOPOD_RECORD_STARTUP_QUALIFICATION_ENV,
  parseTopodProfilePreflight,
  type TopodPreflightRuntimeIdentity,
  type TopodProfilePreflightResponse
} from '../../../shared/remote-runtime/topod-distribution/topod-profile-preflight'
import { assertPosixTopodHost } from './topod-remote-host-support'
import {
  topodWindowsNodeCommandLine,
  topodWindowsSlotOpCommand,
  readTopodWindowsEncodedAnswer
} from './topod-remote-windows-node'
import { readWindowsTopodSlotEntry } from './topod-remote-launch-windows'
import { TOPOD_WINDOWS_RUNTIME_MARKER } from '../host-state/topod-windows-host-script'
import { topodNodeSlotRuntimeCommand, selectTopodSlotEntryCommand } from './topod-remote-runtime'
import { execCommand, isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { SYSTEM_SSH_TRANSPORT_EXIT_CODE } from '../../ssh/system-transport/system-ssh-operation-lifecycle'
import { errorMessage } from '../../../shared/errors/error-message'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import type { TopodHostTransport } from './topod-host-transport'

/** The preflight timed out or lost its channel before the host answered, so it proves nothing about the host. */
export class TopodPreflightUnansweredError extends Error {
  constructor(cause: unknown) {
    super(errorMessage(cause), { cause })
    this.name = 'TopodPreflightUnansweredError'
  }
}

export function topodProfilePreflightCommand(
  host: RemoteHostPlatform,
  directory: string,
  nonce: string,
  probeDaemonsUnder?: string,
  recordStartupQualification = false
): string {
  assertPosixTopodHost(host)
  const standalone = quotePosixShell(
    joinRemotePath(host, directory, TOPOD_STANDALONE_POSIX_EXECUTABLE)
  )
  // New candidates use either a standalone binary or pinned Node; host Node fallback could mask an incomplete slot.
  const marker = quotePosixShell(
    joinRemotePath(host, directory, TOPOD_NODE_RUNTIME_MARKER_FILENAME)
  )
  const launch = [
    'TOPO_BACKGROUND_LAUNCH=1',
    ...(recordStartupQualification ? [`${TOPOD_RECORD_STARTUP_QUALIFICATION_ENV}=1`] : []),
    '"$topod_runtime"',
    '${topod_entry:+"$topod_entry"}',
    TOPOD_PROFILE_PREFLIGHT_FLAG,
    quotePosixShell(nonce),
    ...(probeDaemonsUnder === undefined ? [] : [quotePosixShell(probeDaemonsUnder)])
  ].join(' ')
  return (
    `if [ -x ${standalone} ]; then topod_runtime=${standalone}; topod_entry=; ` +
    `elif [ -e ${marker} ]; then ${topodNodeSlotRuntimeCommand(host, directory)}${selectTopodSlotEntryCommand(host, directory)}; ` +
    `else exit 78; fi; unset BUN_BE_BUN BUN_OPTIONS; ${launch}`
  )
}

/** Qualify the candidate; given the served data root, it also names the daemon generations alive there. */
export async function preflightInstalledTopod(options: {
  conn: TopodHostTransport
  host: RemoteHostPlatform
  remoteInstallDir: string
  probeDaemonsUnder?: string
  /** POSIX only: the candidate records its startup qualification once its full check passes. */
  recordStartupQualification?: boolean
  fullVersion: string
  /** Override for cross-version updates whose bundled Node differs from the running build's pin. */
  expectedRuntimeIdentity?: TopodPreflightRuntimeIdentity
  signal?: AbortSignal
}): Promise<TopodProfilePreflightResponse> {
  const nonce = randomUUID()
  const command = isWindowsRemoteHost(options.host)
    ? await windowsTopodProfilePreflightCommand(options, nonce)
    : topodProfilePreflightCommand(
        options.host,
        options.remoteInstallDir,
        nonce,
        options.probeDaemonsUnder,
        options.recordStartupQualification
      )
  const output = await execPreflightCommand(options.conn, command, {
    signal: options.signal,
    timeoutMs: TOPOD_PROFILE_PREFLIGHT_TIMEOUT_MS,
    wrapCommand: !isWindowsRemoteHost(options.host)
  })
  return parseTopodProfilePreflight(
    output,
    nonce,
    options.expectedRuntimeIdentity ?? [
      TOPOD_NODE_RUNTIME_IDENTITY,
      { runtime: 'bun', runtimeVersion: '*' }
    ],
    options.fullVersion
  )
}

async function execPreflightCommand(
  conn: TopodHostTransport,
  command: string,
  options: NonNullable<Parameters<typeof execCommand>[2]>
): Promise<string> {
  const systemSsh = conn.usesSystemSshTransport?.() === true
  try {
    return await execCommand(conn, command, options)
  } catch (error) {
    // Only the remote command's own exit is the host's answer; OpenSSH exits 255 for itself.
    const hostExited =
      isSshCommandExitError(error) &&
      !(systemSsh && error.exitCode === SYSTEM_SSH_TRANSPORT_EXIT_CODE)
    if (hostExited || options.signal?.aborted) {
      throw error
    }
    throw new TopodPreflightUnansweredError(error)
  }
}

// Windows uses plain argv; topod opens no window and needs no background-launch environment.
async function windowsTopodProfilePreflightCommand(
  options: {
    conn: TopodHostTransport
    host: RemoteHostPlatform
    remoteInstallDir: string
    probeDaemonsUnder?: string
    signal?: AbortSignal
  },
  nonce: string
): Promise<string> {
  const { host, remoteInstallDir } = options
  const slotAnswer = await execPreflightCommand(
    options.conn,
    topodWindowsSlotOpCommand(host, remoteInstallDir, 'slot-runtime', [remoteInstallDir]),
    { signal: options.signal, wrapCommand: false }
  )
  const runtime = readTopodWindowsEncodedAnswer(slotAnswer, TOPOD_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this topod slot needs.')
  }
  const slotEntry = readWindowsTopodSlotEntry(slotAnswer, host, remoteInstallDir)
  return topodWindowsNodeCommandLine(runtime, [
    ...(slotEntry ? [slotEntry] : []),
    TOPOD_PROFILE_PREFLIGHT_FLAG,
    nonce,
    ...(options.probeDaemonsUnder === undefined ? [] : [options.probeDaemonsUnder])
  ])
}
