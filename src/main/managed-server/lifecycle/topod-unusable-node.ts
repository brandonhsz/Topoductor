import { TOPOD_NODE_RUNTIME_MARKER_FILENAME } from '#shared/remote-runtime/topod-distribution/topod-artifacts'
import { errorMessage } from '#shared/errors/error-message'
import { quotePosixShell } from '#shared/shell/launch/shell-argument-quoting'
import { isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { topodSlotDir, type TopodSlotOptions } from '../activation/topod-recovery-slot'
import { TopodProgramMissingError } from '../install/topod-remote-build-hash'
import * as node from '../install/node-runtime/topod-remote-node-runtime-commands'
import { REMOTE_NODE_RUNTIME_READY } from '../install/node-runtime/topod-remote-node-runtime-report'
import * as runtime from '../install/topod-remote-runtime'
import { readTopodRemote } from '../install/topod-remote-runtime-control'
import { REMOTE_STAGE_PREFIX } from '../install/upload/remote-install-completeness-command'
import { resolveTopodRuntimeTarget } from './topod-runtime-target'

/** Leaves the host as it is. Answers the failure itself unless the host names its Node program as the cause. */
export async function nameUnusableNode(
  options: TopodSlotOptions,
  version: string,
  failure: unknown
): Promise<unknown> {
  const { host } = options
  const unusable =
    isSshCommandExitError(failure) && failure.exitCode === runtime.TOPOD_RUNTIME_UNUSABLE_EXIT_CODE
  if (host.os === 'win32' || !unusable) {
    return failure
  }
  try {
    const slot = topodSlotDir(options, version)
    const target = await resolveTopodRuntimeTarget(options)
    const dir = node.remoteNodeRuntimeDir(host, slot, target)
    const program = quotePosixShell(node.posixNodeRuntimeExecutable(host, dir))
    const marker = quotePosixShell(joinRemotePath(host, slot, TOPOD_NODE_RUNTIME_MARKER_FILENAME))
    const trial = `${quotePosixShell(joinRemotePath(host, slot, REMOTE_STAGE_PREFIX))}$$`
    const answer = await readTopodRemote(
      options,
      // A lock that could not be stored ends with 78 too; a usable program answers nothing.
      `[ -e ${marker} ] || exit 0; (${runtime.topodNodeSlotRuntimeCommand(host, slot)}) 2>/dev/null && exit 0; ` +
        // An install first keeps a copy of each file it replaces, and can't if this one allows neither.
        `if [ ! -r ${marker} ] && [ -w ${quotePosixShell(slot)} ] && ! { ln -- ${marker} ${trial} 2>/dev/null && rm -f -- ${trial}; }; then echo kept; ` +
        `elif { [ ! -e ${program} ] && [ ! -L ${program} ]; } || ` +
        `[ "$(${node.probeRemoteNodeRuntimeCommand(host, dir, target)})" = ${REMOTE_NODE_RUNTIME_READY} ]; ` +
        `then echo gone; else echo kept; fi`
    )
    const state = answer.trim()
    return state === 'gone' || state === 'kept'
      ? new TopodProgramMissingError(state, errorMessage(failure))
      : failure
  } catch {
    return failure
  }
}
