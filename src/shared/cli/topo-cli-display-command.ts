import { isCommandToolName } from '../native-chat/tools/native-chat-tool-activity'
import { escapeRegex } from '../text/regex-escaping'

/** How bot prompts launch this session's Topo CLI on POSIX shells; a login shell's PATH can name another install. */
export const TOPO_CLI_SHELL_LAUNCHER = '"${TOPO_CLI_COMMAND:-topo}"'

/** The launcher's absolute path as one plain word, as a local Codex bot is given it. */
const TOPO_CLI_PATH = String.raw`/(?:[\w./:=@,+-]*/)?topo(?:-dev|-ide)?`
const WHOLE_TOPO_CLI_PATH = new RegExp(`^${TOPO_CLI_PATH}$`)

/** By name only: a client can't know its host's launcher path, so this never approves a command. */
export function isTopoCliPath(word: string): boolean {
  return WHOLE_TOPO_CLI_PATH.test(word)
}

// A run position: input start or a command separator, then any reserved word, env assignment or
// `timeout N` before the command. Quoted strings and escaped characters are consumed whole (quotes to the
// end when unclosed), so a launcher inside a quoted argument or after `\;` is never at a run position.
const RUN_PREFIX = String.raw`(?:^|[;&|(\n])(?:[ \t]*(?:(?:if|then|elif|else|do|while|until|!|\{)(?=[ \t])|[A-Za-z_]\w*=(?:[^\s;&|()'"\\]|\\.|'[^']*'|"(?:\\[\s\S]|[^"\\])*")*(?=[ \t])|timeout[ \t]+[^\s;&|()'"]+(?=[ \t])))*[ \t]*`
// The launcher is the whole program word: `"${TOPO_CLI_COMMAND:-topo}"-helper` runs another program.
const PROGRAM_WORD_END = String.raw`(?=[\s;&|()<>]|\\\r?\n|$)`
function atRunPosition(launcher: string): RegExp {
  return new RegExp(
    String.raw`(${RUN_PREFIX})(?:${launcher})${PROGRAM_WORD_END}|'[^']*(?:'|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|\\[\s\S]`,
    'g'
  )
}
const SHELL_LAUNCHER = escapeRegex(TOPO_CLI_SHELL_LAUNCHER)
const SHELL_LAUNCHER_AT_RUN_POSITION = atRunPosition(SHELL_LAUNCHER)
const LAUNCHER_AT_RUN_POSITION = atRunPosition(`${SHELL_LAUNCHER}|${TOPO_CLI_PATH}`)

function plainLauncher(match: string, runPrefix: string | undefined): string {
  return runPrefix === undefined ? match : `${runPrefix}topo`
}

/** A shell tool's command as the owner reads it: the launcher reads `topo` where it runs, and a search for it stays as written. Display only.
 *  Never pass `shortensPath` for a permission ask: a repo can ship its own `topo`, so an ask shows which one runs. */
export function topoCliDisplayToolInput(
  toolName: string | null | undefined,
  input: string,
  shortensPath = false
): string {
  const mayRunLauncher =
    input.includes(TOPO_CLI_SHELL_LAUNCHER) || (shortensPath && input.includes('/topo'))
  return mayRunLauncher && isCommandToolName(toolName ?? '')
    ? input.replace(
        shortensPath ? LAUNCHER_AT_RUN_POSITION : SHELL_LAUNCHER_AT_RUN_POSITION,
        plainLauncher
      )
    : input
}
