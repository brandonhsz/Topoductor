import { TOPOD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/topod-distribution/topod-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { TOPOD_PID_FILENAME } from '../install/topod-remote-host-support'
import {
  parseTopodStopOutcome,
  stopTopodCommand,
  type TopodStopOutcome
} from '../install/topod-remote-process-control'
import { execTopodRemote } from '../install/topod-remote-runtime-control'
import type { TopodSlotOptions } from './topod-recovery-slot'

export const TOPOD_SLOT_STOP_WAIT_SECONDS = 20

/** `justLaunched` only for a slot this run started; otherwise the readiness PID must agree. */
export async function stopTopodSlot(
  options: TopodSlotOptions,
  remoteDir: string,
  justLaunched: boolean,
  expectedPid?: number
): Promise<TopodStopOutcome> {
  return parseTopodStopOutcome(
    await execTopodRemote(
      options,
      stopTopodCommand(
        options.host,
        remoteDir,
        justLaunched
          ? {
              waitSeconds: TOPOD_SLOT_STOP_WAIT_SECONDS,
              justLaunched: true,
              nodePath: options.nodePath,
              ...(expectedPid !== undefined ? { expectedPid } : {})
            }
          : { waitSeconds: TOPOD_SLOT_STOP_WAIT_SECONDS, nodePath: options.nodePath }
      )
    )
  )
}

/** Kills a Bun server that outlasts its stop, once the host shows the PID still runs this slot; never a Node one. */
export async function stopTopodSlotKillingStuckBun(
  options: TopodSlotOptions,
  remoteDir: string,
  expectedPid: number | undefined
): Promise<TopodStopOutcome> {
  const stopped = await stopTopodSlot(options, remoteDir, true, expectedPid)
  if (stopped !== 'still-running' || expectedPid === undefined || options.host.os !== 'linux') {
    return stopped
  }
  // Its own command: one that waited out the stop first could reach the exec timeout.
  return parseTopodStopOutcome(
    await execTopodRemote(
      options,
      stopTopodCommand(options.host, remoteDir, {
        waitSeconds: 0,
        justLaunched: true,
        expectedPid,
        nodePath: options.nodePath,
        killBunAfterWait: true
      })
    )
  )
}

/** An app that quit mid-switch leaves a hung Bun server no readiness to stop it by; its PID file still names it. */
export async function stopInterruptedBunSlot(
  options: TopodSlotOptions,
  remoteDir: string
): Promise<TopodStopOutcome> {
  const inSlot = (name: string): string =>
    quotePosixShell(joinRemotePath(options.host, remoteDir, name))
  const pid = await execTopodRemote(
    options,
    `[ -x ${inSlot(TOPOD_STANDALONE_POSIX_EXECUTABLE)} ] && cat ${inSlot(TOPOD_PID_FILENAME)} 2>/dev/null || true`
  )
  return /^\d+$/u.test(pid.trim())
    ? stopTopodSlotKillingStuckBun(options, remoteDir, Number(pid))
    : 'unknown'
}
