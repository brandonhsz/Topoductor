/** Capture before Topo inserts its managed-script shell. */
export const HOOK_PARENT_CAPTURE = 'TOPO_HOOK_AGENT_PID="${PPID:-}"; export TOPO_HOOK_AGENT_PID; '

// Uncached, as no builtin tells a reused PID from its old process: Linux reads /proc, macOS runs only ps.
export function buildHookProcessCapture(): string[] {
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
    '    case "$topo_agent_start" in ""|*[!0-9]*) ;; *)',
    '      [ -z "$topo_agent_boot" ] || topo_agent_process="{\\"pid\\":$topo_agent_pid,\\"platform\\":\\"linux\\",\\"startTime\\":\\"$topo_agent_boot:$topo_agent_start\\"}" ;; esac',
    // Bash sets OSTYPE on macOS; other shells still ask uname.
    '  elif case "${OSTYPE-}" in darwin*) ;; *) [ "$(uname -s 2>/dev/null)" = Darwin ] ;; esac; then',
    '    topo_agent_cmdline=$(exec /bin/ps -p "$topo_agent_pid" -o ppid=,args= 2>/dev/null)',
    '    topo_agent_cmdline=${topo_agent_cmdline#"${topo_agent_cmdline%%[! ]*}"}',
    '    topo_agent_ppid=${topo_agent_cmdline%% *}',
    '    topo_agent_cmdline=${topo_agent_cmdline#* }',
    '    topo_agent_cmdline=${topo_agent_cmdline#"${topo_agent_cmdline%%[! ]*}"}',
    // Match the shell on argv[0] only: an agent's prompt in its args can quote this wrapper.
    '    case "${topo_agent_cmdline%% *}" in sh|*/sh|dash|*/dash|bash|*/bash|zsh|*/zsh)',
    '      case "$topo_agent_cmdline" in *TOPO_HOOK_AGENT_PID=*)',
    '        case "$topo_agent_ppid" in ""|0|1|*[!0-9]*) ;; *) topo_agent_pid=$topo_agent_ppid ;; esac ;; esac ;; esac',
    // Match the host probe's timezone when comparing local-time lstart strings.
    '    topo_agent_start=$(TZ=UTC0 LC_ALL=C exec /bin/ps -p "$topo_agent_pid" -o lstart= 2>/dev/null)',
    '    topo_agent_start=${topo_agent_start#"${topo_agent_start%%[! ]*}"}',
    '    topo_agent_start=${topo_agent_start%"${topo_agent_start##*[! ]}"}',
    '    [ -z "$topo_agent_start" ] || topo_agent_process="{\\"pid\\":$topo_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\"$topo_agent_start\\"}"',
    '  fi ;;',
    'esac',
    // A tmux pane's own server, socket and pane id; only a lookup hint for the host's attachment check.
    'topo_tmux_pane=',
    'case "${TMUX_PANE:-}" in %[0-9]*) [ -z "${TMUX:-}" ] || topo_tmux_pane="$TMUX_PANE ${TMUX%,*,*}" ;; esac'
  ]
}
