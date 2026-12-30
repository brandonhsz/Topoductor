/** Capture before Topo inserts its managed-script shell. */
export const HOOK_PARENT_CAPTURE = 'TOPO_HOOK_AGENT_PID="${PPID:-}"; export TOPO_HOOK_AGENT_PID; '

const DARWIN_PS_STEP_UP = [
  '    topo_agent_cmdline=$(exec /bin/ps -p "$topo_agent_pid" -o ppid=,args= 2>/dev/null)',
  '    topo_agent_cmdline=${topo_agent_cmdline#"${topo_agent_cmdline%%[! ]*}"}',
  '    topo_agent_ppid=${topo_agent_cmdline%% *}',
  '    topo_agent_cmdline=${topo_agent_cmdline#* }',
  '    topo_agent_cmdline=${topo_agent_cmdline#"${topo_agent_cmdline%%[! ]*}"}',
  // Match the shell on argv[0] only: an agent's prompt in its args can quote this wrapper.
  '    case "${topo_agent_cmdline%% *}" in sh|*/sh|dash|*/dash|bash|*/bash|zsh|*/zsh)',
  '      case "$topo_agent_cmdline" in *TOPO_HOOK_AGENT_PID=*)',
  '        case "$topo_agent_ppid" in ""|0|1|*[!0-9]*) ;; *) topo_agent_pid=$topo_agent_ppid ;; esac ;; esac ;; esac'
]

const DARWIN_PS_LSTART = [
  // Match the host probe's timezone when comparing local-time lstart strings.
  '    topo_agent_start=$(TZ=UTC0 LC_ALL=C exec /bin/ps -p "$topo_agent_pid" -o lstart= 2>/dev/null)',
  '    topo_agent_start=${topo_agent_start#"${topo_agent_start%%[! ]*}"}',
  '    topo_agent_start=${topo_agent_start%"${topo_agent_start##*[! ]}"}',
  '    [ -z "$topo_agent_start" ] || topo_agent_process="{\\"pid\\":$topo_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\"$topo_agent_start\\"}"'
]

function buildDarwinPsCapture(agentExecutableGlob?: string): string[] {
  if (!agentExecutableGlob) {
    return [...DARWIN_PS_STEP_UP, ...DARWIN_PS_LSTART]
  }
  return [
    ...DARWIN_PS_STEP_UP,
    // CLAUDE_CODE_SHELL_PREFIX wrappers can sit between $PPID and the agent and hide their args from the shell step-up.
    // The step-up already read argv[0], so an unwrapped agent needs no extra ps.
    `    case "\${topo_agent_cmdline%% *}" in ${agentExecutableGlob}) ;; *)`,
    '      topo_agent_walk_pid=$topo_agent_pid topo_agent_walk_steps=0 topo_agent_matched_pid=',
    '      while [ "$topo_agent_walk_steps" -lt 8 ]; do',
    '        case "$topo_agent_walk_pid" in ""|0|1|*[!0-9]*) break ;; esac',
    '        topo_agent_walk_row=$(exec /bin/ps -p "$topo_agent_walk_pid" -o ppid=,comm= 2>/dev/null)',
    '        topo_agent_walk_row=${topo_agent_walk_row#"${topo_agent_walk_row%%[! ]*}"}',
    '        case "$topo_agent_walk_row" in *" "*) ;; *) break ;; esac',
    '        topo_agent_walk_ppid=${topo_agent_walk_row%% *}',
    '        topo_agent_walk_comm=${topo_agent_walk_row#* }',
    '        topo_agent_walk_comm=${topo_agent_walk_comm#"${topo_agent_walk_comm%%[! ]*}"}',
    `        case "$topo_agent_walk_comm" in ${agentExecutableGlob}) topo_agent_matched_pid=$topo_agent_walk_pid; break ;; esac`,
    '        topo_agent_walk_pid=$topo_agent_walk_ppid',
    '        topo_agent_walk_steps=$((topo_agent_walk_steps + 1))',
    '      done',
    '      [ -z "$topo_agent_matched_pid" ] || topo_agent_pid=$topo_agent_matched_pid',
    '    esac',
    ...DARWIN_PS_LSTART
  ]
}

/** Linux reads /proc; macOS needs ps. With `reuseOnToolEvents`, a tool event (`topo_hook_tool_event`, set by
 *  the hook script) takes the pane's last ps answer for the same PID and launch; every other event asks ps
 *  again (Claude sends SessionStart first and Antigravity sends PreInvocation first), so a reused PID never
 *  inherits an old answer. Needs `buildPosixHookMetadataCacheLines` first. */
export function buildHookProcessCapture(
  options: {
    reuseOnToolEvents?: boolean
    createCacheFile?: boolean
    agentExecutableGlob?: string
  } = {}
): string[] {
  const darwinPs = buildDarwinPsCapture(options.agentExecutableGlob)
  const writeGuard = options.createCacheFile
    ? '[ -z "$topo_agent_cache" ] || { [ ! -f "$topo_agent_cache" ] && [ -z "$topo_agent_record" ]; }'
    : '[ ! -f "$topo_agent_cache" ]'
  const darwin = options.reuseOnToolEvents
    ? [
        '    topo_agent_cache= topo_agent_cached= topo_agent_header= topo_agent_key="$topo_agent_pid ${#TOPO_AGENT_LAUNCH_TOKEN}:${TOPO_AGENT_LAUNCH_TOKEN:-}"',
        // The pane's header cache file holds the record as its second line.
        '    if topo_hook_cache_file; then',
        '      topo_agent_cache=$topo_hook_cache_path',
        '      topo_hook_cache_read',
        '      topo_agent_header=$topo_hook_cache_line topo_agent_cached=$topo_hook_cache_agent',
        '    fi',
        `    case "\${topo_hook_tool_event:-}:$topo_agent_cached" in "1:$topo_agent_key {\\"pid\\":$topo_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\""?*'"}') topo_agent_process=\${topo_agent_cached#"$topo_agent_key "} ;; esac`,
        '    if [ -z "$topo_agent_process" ]; then',
        ...darwinPs.map((line) => `  ${line}`),
        // Only the hook's own caller (an unwrapped shell's PID is new on every run), and never over another
        // live agent sharing the pane, which would evict it on every switch.
        '      topo_agent_owner=${topo_agent_cached%% *}',
        '      case "$topo_agent_owner" in ""|*[!0-9]*|"$topo_agent_pid") ;; *) ! kill -0 "$topo_agent_owner" 2>/dev/null || topo_agent_cache= ;; esac',
        // A failed ps empties the record, so a later tool event can't reuse another process's answer.
        '      topo_agent_record=${topo_agent_process:+"$topo_agent_key $topo_agent_process"}',
        `      ${writeGuard} || [ "$topo_agent_pid" != "\${TOPO_HOOK_AGENT_PID:-}" ] || [ "$topo_agent_cached" = "$topo_agent_record" ] || topo_hook_cache_write "$topo_agent_cache" "$topo_agent_header" "$topo_agent_record"`,
        '    fi'
      ]
    : darwinPs
  return [
    'topo_agent_process= topo_agent_pid="${TOPO_HOOK_AGENT_PID:-}"',
    // Field 2 after the command name is ppid; field 20 is the start time in clock ticks since boot.
    'topo_agent_stat_fields() { topo_agent_ppid=${2-}; topo_agent_start=${20-}; }',
    '[ -z "${TOPO_PANE_KEY:-}" ] || case "$topo_agent_pid" in ""|*[!0-9]*) ;; *)',
    '  if [ -r "/proc/$topo_agent_pid/stat" ]; then',
    '    topo_agent_stat= topo_agent_line= topo_agent_boot= topo_agent_start= topo_agent_ppid= topo_agent_cmdline=',
    // Read to EOF: a command name may contain a newline, and the strip below takes the last ") ".
    '    while IFS= read -r topo_agent_line || [ -n "$topo_agent_line" ]; do topo_agent_stat="$topo_agent_stat$topo_agent_line "; topo_agent_line=; done 2>/dev/null < "/proc/$topo_agent_pid/stat"',
    '    topo_agent_stat_fields ${topo_agent_stat##*) }',
    // agy runs hooks via `sh -c`; a shell that forks for it leaves $PPID on that short-lived wrapper.
    '    case "${topo_agent_stat%%) *}" in *" (sh"|*" (dash"|*" (bash"|*" (zsh")',
    '      while IFS= read -r topo_agent_line || [ -n "$topo_agent_line" ]; do topo_agent_cmdline="$topo_agent_cmdline$topo_agent_line "; topo_agent_line=; done 2>/dev/null < "/proc/$topo_agent_pid/cmdline"',
    '      case "$topo_agent_cmdline" in *TOPO_HOOK_AGENT_PID=*)',
    '        case "$topo_agent_ppid" in ""|0|1|*[!0-9]*) ;; *)',
    '          if [ -r "/proc/$topo_agent_ppid/stat" ]; then',
    '            topo_agent_pid=$topo_agent_ppid topo_agent_stat= topo_agent_line= topo_agent_start=',
    '            while IFS= read -r topo_agent_line || [ -n "$topo_agent_line" ]; do topo_agent_stat="$topo_agent_stat$topo_agent_line "; topo_agent_line=; done 2>/dev/null < "/proc/$topo_agent_pid/stat"',
    '            topo_agent_stat_fields ${topo_agent_stat##*) }',
    '          fi ;; esac ;; esac ;; esac',
    '    IFS= read -r topo_agent_boot 2>/dev/null < /proc/sys/kernel/random/boot_id',
    // A sandbox's own PID namespace numbers this PID, so the host must not look it up. Only the root
    // namespace has kthreadd as PID 2; seeing it and this shell's own PID there saves the readlink fork.
    '    topo_agent_ns= topo_agent_kthreadd= topo_agent_self=',
    '    IFS= read -r topo_agent_kthreadd 2>/dev/null < /proc/2/comm',
    '    IFS=" " read -r topo_agent_self topo_agent_line 2>/dev/null < /proc/self/stat',
    '    [ "$topo_agent_kthreadd $topo_agent_self" = "kthreadd $$" ] || topo_agent_ns=$(readlink /proc/self/ns/pid 2>/dev/null)',
    '    case "$topo_agent_ns" in "pid:["*"]") topo_agent_ns=",\\"pidNamespace\\":\\"$topo_agent_ns\\"" ;; *) topo_agent_ns= ;; esac',
    '    case "$topo_agent_start" in ""|*[!0-9]*) ;; *)',
    '      [ -z "$topo_agent_boot" ] || topo_agent_process="{\\"pid\\":$topo_agent_pid,\\"platform\\":\\"linux\\",\\"startTime\\":\\"$topo_agent_boot:$topo_agent_start\\"$topo_agent_ns}" ;; esac',
    // Bash sets OSTYPE on macOS; other shells still ask uname.
    '  elif case "${OSTYPE-}" in darwin*) ;; *) [ "$(uname -s 2>/dev/null)" = Darwin ] ;; esac; then',
    ...darwin,
    '  fi ;;',
    'esac',
    ...buildHookTmuxPaneCapture()
  ]
}

/** A tmux pane's own server, socket and pane id: a hook from inside tmux names a conversation its
 *  server, not the Topo pane, keeps alive; also a lookup hint for the host's attachment check. */
export function buildHookTmuxPaneCapture(): string[] {
  return [
    'topo_tmux_pane=',
    'case "${TMUX_PANE:-}" in %[0-9]*) [ -z "${TMUX:-}" ] || topo_tmux_pane="$TMUX_PANE ${TMUX%,*,*}" ;; esac',
    '[ "$topo_tmux_pane" != "${TOPO_INHERITED_TMUX:-}" ] || topo_tmux_pane='
  ]
}
