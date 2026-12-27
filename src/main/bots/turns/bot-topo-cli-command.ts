// How a bot's instructions name this app's Topo CLI, and how Look around reads that name back.
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import { TOPO_CLI_SHELL_LAUNCHER } from '../../../shared/cli/topo-cli-display-command'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { thisAppTopoCliLauncher } from '../../cli/launchers/this-app-topo-cli-launcher'
import { BOT_CLI_PREFIX, PLAIN_WORD } from '../look-around/bot-look-around-shell-syntax'

// Windows shells don't expand the launcher's form.
export const BOT_TOPO_CLI = process.platform === 'win32' ? 'topo' : TOPO_CLI_SHELL_LAUNCHER

export type BotSessionPlace = Partial<
  Pick<AgentSessionRecord['location'], 'executionHostId' | 'wslDistro'>
>

/** This app's launcher when a POSIX shell takes its path as one plain word. */
function plainLauncherPath(): string | null {
  if (process.platform === 'win32' || !hasAppEnvironment()) {
    return null
  }
  const launcher = thisAppTopoCliLauncher(getAppEnvironment().getPath('userData'))
  return launcher?.startsWith('/') && PLAIN_WORD.test(launcher) ? launcher : null
}

/** Codex's command rules can't split a line whose program is quoted or expanded, so its local
 *  sessions get the plain path when there is one. */
export function botTopoCliCommand(
  agent: string | undefined,
  place: BotSessionPlace | undefined
): string {
  const local = place?.executionHostId === LOCAL_EXECUTION_HOST_ID && !place.wslDistro
  return (agent === 'codex' && local && plainLauncherPath()) || BOT_TOPO_CLI
}

/** `command` with either name a bot is given for this app's CLI read as `topo`. Any other path,
 *  however like the launcher's, stays as written. */
export function withBareTopoName(command: string): string {
  if (command.startsWith(BOT_CLI_PREFIX)) {
    return `topo ${command.slice(BOT_CLI_PREFIX.length)}`
  }
  const launcher = plainLauncherPath()
  return launcher && command.startsWith(`${launcher} `)
    ? `topo${command.slice(launcher.length)}`
    : command
}
