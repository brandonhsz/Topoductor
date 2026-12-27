/** Which POSIX slots still have a process running from them: a server, or a terminal daemon or host that outlived it. */
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { posixProcessArgsShellFunction } from './topod-remote-host-support'
import {
  execCommand,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import type { TopodHostTransport } from './topod-host-transport'

const DONE = 'TOPOD_SLOT_PROCESSES_DONE'

function slotProcessesCommand(
  host: RemoteHostPlatform,
  userDataDir: string,
  dirNames: readonly string[]
): string {
  const daemonDir = quotePosixShell(joinRemotePath(host, userDataDir, 'daemon'))
  return [
    `topod_ddir=${daemonDir};`,
    posixProcessArgsShellFunction(),
    // A live daemon whose arguments cannot be read could run from any slot.
    'for topod_df in "$topod_ddir"/daemon-v*.pid "$topod_ddir"/relay/daemon-v*.pid; do [ -f "$topod_df" ] || continue;',
    '[ -r "$topod_df" ] || exit 0;',
    'topod_dp=$(sed -n -e \'s/.*"pid" *: *\\([0-9][0-9]*\\).*/\\1/p\' -e \'s/^\\([0-9][0-9]*\\)$/\\1/p\' "$topod_df" | head -n 1);',
    '[ -n "$topod_dp" ] || continue; kill -0 "$topod_dp" 2>/dev/null || continue;',
    'topod_args "$topod_dp" >/dev/null || exit 0;',
    'done;',
    'if topod_all=$(ps -ww -eo args= 2>/dev/null) && [ -n "$topod_all" ]; then :;',
    'elif [ -r /proc/self/cmdline ]; then',
    'topod_all=$(for topod_p in /proc/[0-9]*; do tr "\\000" " " < "$topod_p/cmdline" 2>/dev/null; echo; done);',
    'else exit 0; fi;',
    // The slashes are added here so this command's own arguments never match.
    `for topod_n in ${dirNames.map(quotePosixShell).join(' ')}; do`,
    'case "$topod_all" in *"/$topod_n/"*) echo "IN_USE $topod_n";; esac; done;',
    `echo ${DONE}`
  ].join(' ')
}

/** Null when any answer is missing, which keeps every slot. */
export async function slotsWithRunningProcesses(
  target: {
    conn: TopodHostTransport
    host: RemoteHostPlatform
    userDataDir: string
    signal?: AbortSignal
  },
  dirNames: readonly string[]
): Promise<string[] | null> {
  try {
    const output = await execCommand(
      target.conn,
      slotProcessesCommand(target.host, target.userDataDir, dirNames),
      { signal: target.signal }
    )
    const lines = output.split('\n').map((line) => line.trim())
    return lines.includes(DONE) ? dirNames.filter((name) => lines.includes(`IN_USE ${name}`)) : null
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return null
  }
}
