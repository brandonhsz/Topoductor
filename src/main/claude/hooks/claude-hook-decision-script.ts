import { CLAUDE_PRE_TOOL_USE_DECISION } from '../../agent-hooks/tool-events/agent-tool-plugin-hooks'
import { CLAUDE_PERMISSION_REQUEST_DECISION } from '../../agent-hooks/server/claude/claude-permission-hook-hold'

/** How long the POSIX script's PreToolUse curl waits for Topo's answer. */
export const CLAUDE_PRE_TOOL_USE_ANSWER_WAIT_SECONDS = 8

/**
 * Lets Claude Code's PreToolUse hook print Topo's answer (plugins' `agent.tool.before`), and its
 * PermissionRequest hook print a coordinator's or person's answer, instead of a fixed `{}`. Every
 * other event still prints `{}` before it posts. The answer is printed only when it is a decision
 * for that same event; a timeout, an error or no answer prints `{}`, so Claude asks as usual.
 */
export function buildPosixClaudeDecisionPreludeLines(): string[] {
  return [
    'topo_hook_printed=',
    'topo_hook_answer=',
    'topo_hook_decides=',
    // An early exit (a skip path) still prints the `{}` Claude Code needs.
    'topo_hook_finish() {',
    '  [ -z "$topo_hook_printed" ] || return 0',
    '  if [ -n "$topo_hook_answer" ]; then printf \'%s\\n\' "$topo_hook_answer"; else printf \'{}\\n\'; fi',
    '}',
    'trap topo_hook_finish EXIT',
    // This reply makes Claude run the prompt hook async. `prompt_id` (2.1.196+) lets Topo order a late prompt;
    // agents that import Claude's hooks still get `{}`. A tool payload matches early, so a large one is not searched.
    'topo_hook_print_first() {',
    '  topo_hook_printed=1',
    '  case "$payload" in *\'"tool_name":\'*) ;; *\'"hook_event_name":"UserPromptSubmit"\'*) case "${GROK_HOOK_EVENT-}${CURSOR_PROJECT_DIR-}${DEVIN_PROJECT_DIR-}$payload" in \'{\'*\'"prompt_id":"\'*) printf \'{"async":true}\\n\'; return 0 ;; esac ;; esac',
    "  printf '{}\\n'",
    '}'
  ]
}

/** On macOS also sets `topo_hook_tool_event` for the process capture. Every tool payload, PreToolUse and
 *  PermissionRequest included, has the only `"tool_name":` key, so any other event costs one failed search.
 *  Matches bytes: the patterns are ASCII, and UTF-8 matching decodes the whole payload for every pattern. */
export function buildPosixClaudeDecisionModeLines(): string[] {
  return [
    'topo_hook_tool_event= topo_hook_lc=${LC_ALL+1} topo_hook_lc_all=${LC_ALL-}',
    // Only a key is followed by a colon; a quoted value never is. Elsewhere `*` matches at once, so hosts that
    // never reuse the record run main's searches. dash sets no OSTYPE; /proc, which macOS lacks, tells Linux apart.
    `topo_hook_tool_glob='*"tool_name":*' topo_hook_reuses=1; case "\${OSTYPE-}" in darwin*) ;; '') [ ! -r /proc/self/stat ] || topo_hook_tool_glob='*' topo_hook_reuses= ;; *) topo_hook_tool_glob='*' topo_hook_reuses= ;; esac`,
    'LC_ALL=C',
    'case "$payload" in',
    '  $topo_hook_tool_glob) topo_hook_tool_event=$topo_hook_reuses',
    '    case "$payload" in',
    `      *'"hook_event_name":"PreToolUse"'*|*'"hook_event_name": "PreToolUse"'*) topo_hook_decides=${CLAUDE_PRE_TOOL_USE_DECISION}; max_time=${CLAUDE_PRE_TOOL_USE_ANSWER_WAIT_SECONDS} ;;`,
    // Why 126 s: Topo answers within its 122 s hold; the managed entry's 130 s timeout outlasts both.
    // An async entry's output is ignored, so it answers `{}` first like any other event.
    `      *'"hook_event_name":"PermissionRequest"'*|*'"hook_event_name": "PermissionRequest"'*) if [ -n "\${TOPO_HOOK_ASYNC:-}" ]; then printf '{}\\n'; topo_hook_printed=1; else topo_hook_decides=${CLAUDE_PERMISSION_REQUEST_DECISION}; max_time=126; fi ;;`,
    '      *) topo_hook_print_first ;;',
    '    esac ;;',
    '  *) topo_hook_print_first ;;',
    'esac',
    'if [ -n "$topo_hook_lc" ]; then LC_ALL=$topo_hook_lc_all; else unset LC_ALL; fi'
  ]
}

/** Captures the post's reply; a failed curl's partial body is dropped, spooled and answered `{}`. */
export function wrapPosixClaudeDecisionPost(postLines: readonly string[]): string[] {
  return [
    // An event that asked for no decision discards the reply, so it skips the capture subshell.
    'if [ -z "$topo_hook_decides" ]; then',
    ...postLines.map((line, index) =>
      index === postLines.length - 1 ? `${line} >/dev/null 2>&1 || spool_hook_event` : line
    ),
    '  exit 0',
    'fi',
    ...postLines.map((line, index) =>
      index === 0
        ? `topo_hook_reply=$(${line}`
        : index === postLines.length - 1
          ? `${line} 2>/dev/null) || { topo_hook_reply=; spool_hook_event; }`
          : line
    ),
    // Only a decision for the event that asked is printed; anything else stays `{}`.
    'case "$topo_hook_decides:$topo_hook_reply" in',
    `  ${CLAUDE_PRE_TOOL_USE_DECISION}:'{"hookSpecificOutput":{"hookEventName":"PreToolUse"'*'}}') topo_hook_answer=$topo_hook_reply ;;`,
    `  ${CLAUDE_PERMISSION_REQUEST_DECISION}:'{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"'*'}}}') topo_hook_answer=$topo_hook_reply ;;`,
    'esac'
  ]
}
