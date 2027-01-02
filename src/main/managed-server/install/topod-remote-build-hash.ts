import { TOPOD_LAUNCHER_FILENAME } from '#shared/remote-runtime/topod-distribution/topod-artifacts'
import { TOPOD_BUILD_HASH_FILENAME } from '#shared/remote-runtime/topod-distribution/topod-build-identity'
import { quotePosixShell } from '#shared/shell/launch/shell-argument-quoting'
import { isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { readTopodRemote, type TopodRemoteExecTarget } from './topod-remote-runtime-control'
import { remoteSha256Command } from './remote-sha256-command'
import { topodWindowsSlotOpCommand } from './topod-remote-windows-node'
import { TOPOD_BUILD_HASH_MARKER as BUILD_HASH_MARKER } from '../host-state/topod-windows-host-script'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  remoteBasename,
  remoteDirname,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'

const PROGRAM_MISSING_MARKER = '__TOPOD_PROGRAM_MISSING__'

/** The host listed the server's folder, or its parent, and the program is not there or cannot be read. */
export class TopodProgramMissingError extends Error {
  /** Set once installing it again is ruled out on this SSH connection. */
  repairRuledOut: string | null = null
  /** Set once this SSH connection will not install it again, whatever the reason. */
  repairSpent = false

  /** `nodeProgram`: a start found its Node program gone, or found files there that the repair must not or can't replace. */
  constructor(
    readonly nodeProgram: 'gone' | 'kept' | null = null,
    message = 'The Topo server program on this host is missing or cannot be read.'
  ) {
    super(message)
    this.name = 'TopodProgramMissingError'
  }
}

export async function readRemoteTopodBuildHash(
  target: TopodRemoteExecTarget,
  remoteInstallDir: string
): Promise<string> {
  const output = await readTopodRemote(
    target,
    remoteTopodBuildHashCommand(target.host, remoteInstallDir)
  ).catch((error: unknown) => {
    throw isSshCommandExitError(error) && error.stdout.includes(PROGRAM_MISSING_MARKER)
      ? new TopodProgramMissingError()
      : error
  })
  const match = output.match(new RegExp(`${BUILD_HASH_MARKER}\\s+([a-fA-F0-9]{16})`, 'u'))
  if (!match?.[1]) {
    throw new Error('Could not verify the installed topod build hash.')
  }
  return match[1].toLowerCase()
}

function remoteTopodBuildHashCommand(host: RemoteHostPlatform, remoteInstallDir: string): string {
  if (isWindowsRemoteHost(host)) {
    return topodWindowsSlotOpCommand(host, remoteInstallDir, 'build-hash', [
      joinRemotePath(host, remoteInstallDir, TOPOD_LAUNCHER_FILENAME)
    ])
  }
  const buildHashPath = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, TOPOD_BUILD_HASH_FILENAME)
  )
  const standalonePath = quotePosixShell(joinRemotePath(host, remoteInstallDir, 'topod'))
  const path = quotePosixShell(joinRemotePath(host, remoteInstallDir, TOPOD_LAUNCHER_FILENAME))
  // Prefer precomputed `.build-hash` for standalone Bun slots (avoids hashing a ~95 MB binary over SSH);
  // fall back to sha256sum/shasum on the launcher or standalone executable.
  return [
    `if [ -f ${standalonePath} ] && [ -r ${buildHashPath} ]; then`,
    `topo_hash=$(tr -d '\\r\\n' < ${buildHashPath});`,
    `case "$topo_hash" in [0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]) printf '%s %s\\n' ${quotePosixShell(BUILD_HASH_MARKER)} "$topo_hash"; exit 0;; esac; fi;`,
    `if [ -f ${standalonePath} ] && [ -r ${standalonePath} ]; then topo_target=${standalonePath};`,
    `elif [ -f ${path} ] && [ -r ${path} ]; then topo_target=${path};`,
    `else ${reportMissingProgram(host, remoteInstallDir)} exit 1; fi;`,
    `topo_hash=$(${remoteSha256Command('"$topo_target"')});`,
    `case "$topo_hash" in [0-9a-fA-F][0-9a-fA-F]*) printf '%s %.16s\\n' ${quotePosixShell(BUILD_HASH_MARKER)} "$topo_hash";; esac`
  ].join(' ')
}

/** Only a successful listing counts: an unreachable home or a folder without access proves nothing. */
function reportMissingProgram(host: RemoteHostPlatform, remoteInstallDir: string): string {
  const slot = quotePosixShell(remoteInstallDir)
  const base = quotePosixShell(remoteDirname(remoteInstallDir, host))
  const report = `printf '%s\\n' ${quotePosixShell(PROGRAM_MISSING_MARKER)};`
  const listed = (name: string): string => `*/${quotePosixShell(name)}/*`
  const missing = (name: string): string =>
    `case "$topo_names" in ${listed(name)}) [ -f ${slot}/${name} ] && [ ! -r ${slot}/${name} ];; esac`
  return [
    `topo_list() { topo_names=$(ls -A "$1" 2>/dev/null) && topo_names="/$(printf '%s\\n' "$topo_names" | tr '\\n' /)"; };`,
    `if topo_list ${base}; then case "$topo_names" in`,
    `${listed(remoteBasename(remoteInstallDir, host))}) if [ -d ${slot} ] && topo_list ${slot} && ${missing('topod')} && ${missing(TOPOD_LAUNCHER_FILENAME)}; then ${report} fi;;`,
    `*) ${report}`,
    `esac; fi;`
  ].join(' ')
}
