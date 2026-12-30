import type { AgentHookSource } from '#shared/agent-hook-listener/transport/agent-hook-relay'
import { TOPO_HOOK_RAW_JSON_TRANSPORT } from '#shared/agent-hook-listener/configuration/agent-hook-types'
import { AGENT_HOOK_METADATA_CACHE_DIR } from '#shared/agent-hook-listener/transport/agent-hook-spool'
import {
  escapeCurlConfigValueLines,
  posixCurlCommand,
  resolveCurlFdLine,
  resolveEndpointCurlConfigLines
} from './posix-hook-curl-config'

export { buildPosixFormHookPostCommand } from './posix-hook-curl-config'

const PACK_HOOK_METADATA = `printf '%s\\037%s\\037%s\\037%s\\037%s\\037%s' "$TOPO_PANE_KEY" "$TOPO_TAB_ID" "$TOPO_AGENT_LAUNCH_TOKEN" "$TOPO_WORKTREE_ID" "$TOPO_AGENT_HOOK_ENV" "$TOPO_AGENT_HOOK_VERSION" | base64 | tr -d '\\n'`

/** Defines the pane's file in the endpoint's metadata cache: `topo_hook_cache_file` names it,
 *  `topo_hook_cache_read` reads its two lines (packed header, agent process) and `topo_hook_cache_write`
 *  replaces it; and `topo_hook_pack_metadata`, which reuses the packed header and sibling `.curl` config
 *  while every input matches. */
export function buildPosixHookMetadataCacheLines(): string[] {
  return [
    'topo_hook_cache_file() {',
    '  topo_hook_cache_path=',
    // A stale variable must not create state for an absent Topo installation.
    '  [ -r "${TOPO_AGENT_HOOK_ENDPOINT:-}" ] || return 1',
    '  topo_hook_cache_id=$TOPO_PANE_KEY',
    // Name it like the spool file, which may sit on a Windows drive under WSL.
    '  while :; do case "$topo_hook_cache_id" in *[/:]*) topo_hook_cache_id="${topo_hook_cache_id%%[/:]*}_${topo_hook_cache_id#*[/:]}" ;; *) break ;; esac; done',
    `  topo_hook_cache_path="\${TOPO_AGENT_HOOK_ENDPOINT%/*}/${AGENT_HOOK_METADATA_CACHE_DIR}/pane-$topo_hook_cache_id"`,
    '}',
    // Older scripts read only the first line, and rewrite the file without the second.
    'topo_hook_cache_read() {',
    '  topo_hook_cache_line= topo_hook_cache_agent=',
    '  [ -r "$topo_hook_cache_path" ] || return 0',
    '  { IFS= read -r topo_hook_cache_line; IFS= read -r topo_hook_cache_agent; } 2>/dev/null < "$topo_hook_cache_path"',
    '}',
    'topo_hook_cache_write() {',
    '  [ -d "${1%/*}" ] || mkdir -m 700 "${1%/*}" 2>/dev/null || return 0',
    '  umask 077',
    // Rename so a concurrent event never reads half a line; a failed write must not leave the old lines.
    // `true`, not `:`: a failed redirect on a special builtin exits a POSIX shell.
    `  printf '%s\\n' "$2" \${3:+"$3"} 2>/dev/null > "$1.$$" && mv -f "$1.$$" "$1" 2>/dev/null || { true 2>/dev/null > "$1"; [ ! -e "$1.$$" ] || rm -f "$1.$$" 2>/dev/null; }`,
    '}',
    'topo_hook_meta_curl_write() {',
    '  [ -d "${1%/*}" ] || mkdir -m 700 "${1%/*}" 2>/dev/null || return 1',
    '  umask 077',
    // Keep packed metadata (which embeds launchToken) in an owner-only curl config off argv.
    `  printf 'header = "X-Topo-Agent-Hook-Meta: %s"\\n' "$2" 2>/dev/null > "$1.curl.$$" && mv -f "$1.curl.$$" "$1.curl" 2>/dev/null || { rm -f "$1.curl" "$1.curl.$$" 2>/dev/null; return 1; }`,
    '}',
    'topo_hook_pack_metadata() {',
    // Length prefixes keep different inputs from forming the same key.
    '  topo_hook_meta_key="${#TOPO_PANE_KEY}:$TOPO_PANE_KEY ${#TOPO_TAB_ID}:$TOPO_TAB_ID ${#TOPO_AGENT_LAUNCH_TOKEN}:$TOPO_AGENT_LAUNCH_TOKEN ${#TOPO_WORKTREE_ID}:$TOPO_WORKTREE_ID ${#TOPO_AGENT_HOOK_ENV}:$TOPO_AGENT_HOOK_ENV ${#TOPO_AGENT_HOOK_VERSION}:$TOPO_AGENT_HOOK_VERSION"',
    '  topo_hook_meta_file= topo_hook_meta_curl= topo_hook_cache_agent=',
    '  if topo_hook_cache_file; then',
    '    topo_hook_meta_file=$topo_hook_cache_path',
    '    topo_hook_cache_read',
    '    topo_hook_metadata=${topo_hook_cache_line%% *}',
    '    if [ -n "$topo_hook_metadata" ] && [ "${topo_hook_cache_line#* }" = "$topo_hook_meta_key" ]; then',
    '      topo_hook_meta_curl_line=',
    '      [ ! -r "$topo_hook_meta_file.curl" ] || { IFS= read -r topo_hook_meta_curl_line; } 2>/dev/null < "$topo_hook_meta_file.curl"',
    '      if [ "$topo_hook_meta_curl_line" = "header = \\"X-Topo-Agent-Hook-Meta: $topo_hook_metadata\\"" ] || topo_hook_meta_curl_write "$topo_hook_meta_file" "$topo_hook_metadata"; then',
    '        topo_hook_meta_curl="$topo_hook_meta_file.curl"',
    '      fi',
    '      return 0',
    '    fi',
    '  fi',
    `  topo_hook_metadata=$(${PACK_HOOK_METADATA}) && [ -n "$topo_hook_metadata" ] || return 1`,
    '  if [ -n "$topo_hook_meta_file" ]; then',
    // Write .curl before the cache key so a concurrent hit on the new key never observes an older .curl.
    '    if topo_hook_meta_curl_write "$topo_hook_meta_file" "$topo_hook_metadata"; then',
    '      topo_hook_meta_curl="$topo_hook_meta_file.curl"',
    '    fi',
    '    topo_hook_cache_write "$topo_hook_meta_file" "$topo_hook_metadata $topo_hook_meta_key" "$topo_hook_cache_agent"',
    '  fi',
    '  return 0',
    '}'
  ]
}

type PosixAgentHookPostOptions = {
  curlCommand?: string
  indent?: string
  decisionHeaderVar?: string
  /** Take the header from `buildPosixHookMetadataCacheLines` instead of packing it every event. */
  cachedMetadata?: boolean
  /** Convert -K config paths via wslpath when curlCommand may resolve to Windows curl.exe under WSL. */
  windowsCurlFallback?: boolean
}

export function buildPosixAgentHookPostCommand(
  source: AgentHookSource,
  options: PosixAgentHookPostOptions = {}
): string[] {
  const rawCurlCommand = options.curlCommand ?? 'curl'
  const curlCommand = posixCurlCommand(rawCurlCommand)
  const indent = options.indent ?? '  '
  // Only Claude's and Codex's scripts capture this; the host checks the attachment before trusting it.
  const tmux = source === 'claude' || source === 'codex'
  // Names the decision format the script prints; absent, Topo never waits on plugins.
  const decisionLine = options.decisionHeaderVar
    ? `-H "X-Topo-Hook-Decision: \${${options.decisionHeaderVar}:-}" \\`
    : null
  const url =
    source === 'claude'
      ? `"http://127.0.0.1:\${TOPO_AGENT_HOOK_PORT}\${TOPO_CUSTOM_HOOK_PATH:-/hook/${source}}"`
      : `"http://127.0.0.1:\${TOPO_AGENT_HOOK_PORT}/hook/${source}"`
  const packMetadata = options.cachedMetadata
    ? ['  topo_hook_pack_metadata && {']
    : [`  topo_hook_metadata=$(${PACK_HOOK_METADATA}) &&`, '  [ -n "$topo_hook_metadata" ] && {']

  const rawJsonInvoke = (
    cfgFlags: readonly string[],
    lineIndent: string,
    prefix = '',
    suffix = ''
  ): string[] => [
    `${lineIndent}${prefix}printf '%s' "$payload" | ${curlCommand} -sS -X POST ${url} \\`,
    `${lineIndent}${indent}--connect-timeout "\${connect_timeout:-0.5}" --max-time "\${max_time:-1.5}" \\`,
    `${lineIndent}${indent}--noproxy "127.0.0.1" \\`,
    ...cfgFlags.map((flag) => `${lineIndent}${indent}${flag} \\`),
    `${lineIndent}${indent}-H "Content-Type: application/json" \\`,
    `${lineIndent}${indent}-H "X-Topo-Agent-Hook-Meta-Encoding: base64" \\`,
    `${lineIndent}${indent}-H "X-Topo-Agent-Process: \${topo_agent_process:-}" \\`,
    ...(tmux ? [`${lineIndent}${indent}-H "X-Topo-Tmux-Pane: \${topo_tmux_pane:-}" \\`] : []),
    ...(decisionLine ? [`${lineIndent}${indent}${decisionLine}`] : []),
    `${lineIndent}${indent}--data-binary @-${suffix}`
  ]

  const formInvoke = (
    cfgFlags: readonly string[],
    lineIndent: string,
    prefix = '',
    suffix = ''
  ): string[] => [
    `${lineIndent}${prefix}printf '%s' "$payload" | ${curlCommand} -sS -X POST ${url} \\`,
    `${lineIndent}${indent}--connect-timeout "\${connect_timeout:-0.5}" --max-time "\${max_time:-1.5}" \\`,
    `${lineIndent}${indent}--noproxy "127.0.0.1" \\`,
    ...cfgFlags.map((flag) => `${lineIndent}${indent}${flag} \\`),
    `${lineIndent}${indent}-H "Content-Type: application/x-www-form-urlencoded" \\`,
    ...(decisionLine ? [`${lineIndent}${indent}${decisionLine}`] : []),
    `${lineIndent}${indent}--data-urlencode "paneKey=\${TOPO_PANE_KEY}" \\`,
    `${lineIndent}${indent}--data-urlencode "tabId=\${TOPO_TAB_ID}" \\`,
    `${lineIndent}${indent}--data-urlencode "worktreeId=\${TOPO_WORKTREE_ID}" \\`,
    `${lineIndent}${indent}--data-urlencode "env=\${TOPO_AGENT_HOOK_ENV}" \\`,
    `${lineIndent}${indent}--data-urlencode "version=\${TOPO_AGENT_HOOK_VERSION}" \\`,
    `${lineIndent}${indent}--data-urlencode "agentProcess=\${topo_agent_process:-}" \\`,
    ...(tmux ? [`${lineIndent}${indent}--data-urlencode "tmuxPane=\${topo_tmux_pane:-}" \\`] : []),
    `${lineIndent}${indent}--data-urlencode "payload@-"${suffix}`
  ]

  const rawJsonWindowsBranch = options.windowsCurlFallback
    ? [
        `    case ${rawCurlCommand} in`,
        '      (*.exe)',
        '        topo_win_tok_cfg= topo_win_meta_cfg= topo_win_tmp_cfg=',
        '        [ -z "$topo_hook_token_cfg" ] || topo_win_tok_cfg=$(wslpath -w "$topo_hook_token_cfg" 2>/dev/null || true)',
        '        [ -z "${topo_hook_meta_curl:-}" ] || [ ! -r "$topo_hook_meta_curl" ] || topo_win_meta_cfg=$(wslpath -w "$topo_hook_meta_curl" 2>/dev/null || true)',
        '        if [ -n "$topo_win_tok_cfg" ] && [ -n "$topo_win_meta_cfg" ]; then',
        ...rawJsonInvoke(['-K "$topo_win_tok_cfg"', '-K "$topo_win_meta_cfg"'], '          '),
        '        else',
        ...escapeCurlConfigValueLines('topo_curl_tok', '"$TOPO_AGENT_HOOK_TOKEN"', '          '),
        '          umask 077',
        '          topo_win_tmp_cfg=$(mktemp "${TMPDIR:-/tmp}/.topo-hook-curl.XXXXXX" 2>/dev/null) &&',
        `          printf 'header = "X-Topo-Agent-Hook-Token: %s"\\nheader = "X-Topo-Agent-Hook-Meta: %s"\\n' "$topo_curl_tok" "$topo_hook_metadata" > "$topo_win_tmp_cfg" 2>/dev/null &&`,
        '          topo_win_tmp_path=$(wslpath -w "$topo_win_tmp_cfg" 2>/dev/null) &&',
        ...rawJsonInvoke(['-K "$topo_win_tmp_path"'], '          '),
        '          topo_win_rc=$?',
        '          [ -z "$topo_win_tmp_cfg" ] || rm -f "$topo_win_tmp_cfg" 2>/dev/null || :',
        '          (exit "$topo_win_rc")',
        '        fi',
        '        ;;',
        '      (*)'
      ]
    : []

  const rawJsonPosixIndent = options.windowsCurlFallback ? '        ' : '    '
  const rawJsonPosixBody = options.cachedMetadata
    ? [
        `${rawJsonPosixIndent}if [ -n "$topo_hook_token_cfg" ] && [ -n "\${topo_hook_meta_curl:-}" ] && [ -r "$topo_hook_meta_curl" ]; then`,
        ...rawJsonInvoke(
          ['-K "$topo_hook_token_cfg"', '-K "$topo_hook_meta_curl"'],
          `${rawJsonPosixIndent}  `
        ),
        `${rawJsonPosixIndent}else`,
        resolveCurlFdLine(`${rawJsonPosixIndent}  `),
        ...escapeCurlConfigValueLines(
          'topo_curl_tok',
          '"$TOPO_AGENT_HOOK_TOKEN"',
          `${rawJsonPosixIndent}  `
        ),
        ...rawJsonInvoke(
          ['-K "$topo_curl_fd"'],
          `${rawJsonPosixIndent}  `,
          `printf 'header = "X-Topo-Agent-Hook-Token: %s"\\nheader = "X-Topo-Agent-Hook-Meta: %s"\\n' "$topo_curl_tok" "$topo_hook_metadata" | { `,
          '; } 3<&0'
        ),
        `${rawJsonPosixIndent}fi`
      ]
    : [
        resolveCurlFdLine(rawJsonPosixIndent),
        ...escapeCurlConfigValueLines(
          'topo_curl_tok',
          '"$TOPO_AGENT_HOOK_TOKEN"',
          rawJsonPosixIndent
        ),
        ...rawJsonInvoke(
          ['-K "$topo_curl_fd"'],
          rawJsonPosixIndent,
          `printf 'header = "X-Topo-Agent-Hook-Token: %s"\\nheader = "X-Topo-Agent-Hook-Meta: %s"\\n' "$topo_curl_tok" "$topo_hook_metadata" | { `,
          '; } 3<&0'
        )
      ]

  const formWindowsBranch = options.windowsCurlFallback
    ? [
        `  case ${rawCurlCommand} in`,
        '    (*.exe)',
        ...escapeCurlConfigValueLines('topo_curl_tok', '"$TOPO_AGENT_HOOK_TOKEN"', '      '),
        ...escapeCurlConfigValueLines(
          'topo_curl_launch',
          '"${TOPO_AGENT_LAUNCH_TOKEN:-}"',
          '      '
        ),
        '      umask 077',
        '      topo_win_tmp_cfg=$(mktemp "${TMPDIR:-/tmp}/.topo-hook-curl.XXXXXX" 2>/dev/null) &&',
        `      printf 'header = "X-Topo-Agent-Hook-Token: %s"\\ndata-urlencode = "launchToken=%s"\\n' "$topo_curl_tok" "$topo_curl_launch" > "$topo_win_tmp_cfg" 2>/dev/null &&`,
        '      topo_win_tmp_path=$(wslpath -w "$topo_win_tmp_cfg" 2>/dev/null) &&',
        ...formInvoke(['-K "$topo_win_tmp_path"'], '      '),
        '      topo_win_rc=$?',
        '      [ -z "$topo_win_tmp_cfg" ] || rm -f "$topo_win_tmp_cfg" 2>/dev/null || :',
        '      (exit "$topo_win_rc")',
        '      ;;',
        '    (*)'
      ]
    : []

  const formPosixIndent = options.windowsCurlFallback ? '      ' : '  '
  const formPosixBody = [
    resolveCurlFdLine(formPosixIndent),
    ...escapeCurlConfigValueLines('topo_curl_tok', '"$TOPO_AGENT_HOOK_TOKEN"', formPosixIndent),
    ...escapeCurlConfigValueLines(
      'topo_curl_launch',
      '"${TOPO_AGENT_LAUNCH_TOKEN:-}"',
      formPosixIndent
    ),
    ...formInvoke(
      ['-K "$topo_curl_fd"'],
      formPosixIndent,
      `printf 'header = "X-Topo-Agent-Hook-Token: %s"\\ndata-urlencode = "launchToken=%s"\\n' "$topo_curl_tok" "$topo_curl_launch" | { `,
      '; } 3<&0'
    )
  ]

  return [
    `if [ "\${TOPO_AGENT_HOOK_TRANSPORT:-}" = "${TOPO_HOOK_RAW_JSON_TRANSPORT}" ] && command -v base64 >/dev/null 2>&1 && command -v tr >/dev/null 2>&1; then`,
    ...packMetadata,
    ...(options.cachedMetadata || options.windowsCurlFallback
      ? resolveEndpointCurlConfigLines('    ')
      : []),
    ...rawJsonWindowsBranch,
    ...rawJsonPosixBody,
    ...(options.windowsCurlFallback ? ['        ;;', '    esac'] : []),
    '  }',
    'else',
    ...formWindowsBranch,
    ...formPosixBody,
    ...(options.windowsCurlFallback ? ['      ;;', '  esac'] : []),
    'fi'
  ]
}
