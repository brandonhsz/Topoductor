// Typed OMP needs Topo's status extension explicitly; preserve PI_CODING_AGENT_DIR as the user's mutable auth/config/session home.

const OMP_SUBCOMMANDS = [
  '__complete',
  'acp',
  'agents',
  'auth-broker',
  'auth-gateway',
  'bench',
  'commit',
  'completions',
  'config',
  'dry-balance',
  'gallery',
  'grep',
  'grievances',
  'install',
  'join',
  'models',
  'plugin',
  'read',
  'say',
  'search',
  'setup',
  'shell',
  'ssh',
  'stats',
  'tiny-models',
  'token',
  'ttsr',
  'update',
  'usage',
  'worktree',
  'q',
  'wt'
] as const

export function getPosixOmpShellWrapper(): string {
  const subcommands = OMP_SUBCOMMANDS.map((value) => `'${value}'`).join('|')
  return `# Why: OMP does not auto-load Topo's managed status extension; wrap only
# interactive launch invocations so subcommands such as \`omp config\` keep
# their normal argv shape.
__topo_omp_should_skip_extension() {
  case "\${1:-}" in
    'help'|'--help'|'-h'|'--version'|'-v') return 0 ;;
    ${subcommands}) return 0 ;;
  esac
  return 1
}
__topo_omp_cwd_is_usable() {
  local __topo_physical_cwd
  [[ -x . ]] || return 1
  if [[ -n "\${PWD:-}" && -d "\${PWD:-}" ]]; then
    [[ "\${PWD}" -ef . ]]
  else
    # Why compare the path: shell builtins can print a cached path for a deleted cwd.
    __topo_physical_cwd="$(builtin pwd -P 2>/dev/null)" || return 1
    [[ -d "$__topo_physical_cwd" && "$__topo_physical_cwd" -ef . ]]
  fi
}
__topo_omp_exec() {
  if [[ "\${OSTYPE:-}" == darwin* ]]; then
    # Why only omp: macOS gives it Topo's Dock icon, but Claude Code needs the ID to recognize its terminal (#21768).
    # Why exec: macOS bash would stay the foreground process instead of omp. The last command keeps
    # the shell's own not-found message, which automations read; an alias would hide that omp is missing.
    ( unset -f omp; unalias omp 2>/dev/null || :; unset __CFBundleIdentifier; command -v omp >/dev/null && exec omp "$@"; command omp "$@" )
  else
    command omp "$@"
  fi
}
__topo_omp_invoke() {
  local __topo_use_extension="$1"
  shift
  if [[ $__topo_use_extension -eq 1 && -n "\${TOPO_OMP_STATUS_EXTENSION:-}" && -f "\${TOPO_OMP_STATUS_EXTENSION}" ]]; then
    if [[ "\${1:-}" == "launch" ]]; then
      shift
      __topo_omp_exec launch --extension "\${TOPO_OMP_STATUS_EXTENSION}" "$@"
    else
      __topo_omp_exec --extension "\${TOPO_OMP_STATUS_EXTENSION}" "$@"
    fi
  else
    __topo_omp_exec "$@"
  fi
}
__topo_omp() {
  local __topo_use_extension=1
  __topo_omp_should_skip_extension "\${1:-}" && __topo_use_extension=0
  if ! __topo_omp_cwd_is_usable; then
    local __topo_logical_cwd="\${PWD:-\${TOPO_WORKTREE_PATH:-\${TOPO_ROOT_PATH:-}}}"
    # Why: a restored shell can retain the deleted directory inode after its path is recreated.
    (
      if [[ -z "$__topo_logical_cwd" ]]; then
        printf 'Topo: OMP cannot start because no terminal working directory is available. Open a new terminal in an existing directory.\\n' >&2
        return 1
      fi
      if ! builtin cd -P -- "$__topo_logical_cwd" 2>/dev/null; then
        printf 'Topo: OMP cannot access the terminal working directory "%s". Open a new terminal in an existing directory.\\n' "$__topo_logical_cwd" >&2
        return 1
      fi
      __topo_omp_invoke "$__topo_use_extension" "$@"
    )
  else
    __topo_omp_invoke "$__topo_use_extension" "$@"
  fi
}
if [[ -n "\${TOPO_OMP_STATUS_EXTENSION:-}" ]]; then
  # Why the function reserved word: it suppresses alias expansion of the name, which
  # an \`alias omp\` otherwise rewrites at parse time, aborting the rest of the file.
  function omp { __topo_omp "$@"; }
fi
`
}

/**
 * Compact: shares the pane's command line with the startup command (powershell-osc133-bootstrap.ts).
 * A batch file ends its arguments at the first newline, so a multi-line prompt goes straight to the
 * Bun entry point that npm's `omp.cmd` wraps, or is refused.
 */
export function getPowerShellOmpShellWrapper(): string {
  const skip = ['help', '--help', '-h', '--version', '-v', ...OMP_SUBCOMMANDS].join(' ')
  return `# Why: OMP does not auto-load Topo's managed status extension; wrap only
# interactive launch invocations so subcommands such as \`omp config\` keep
# their normal argv shape.
if ($env:TOPO_OMP_STATUS_EXTENSION -or -not (Test-Path Function:omp)) {
    function Global:omp {
        Set-StrictMode -Off
        $x = $env:TOPO_OMP_STATUS_EXTENSION
        $e = @(Get-Command omp -Type Application,ExternalScript -ea 0)[0].Source
        $a = $args
        if ('${skip}'.Split(' ') -notcontains $args[0] -and [IO.File]::Exists($x)) {
            $a = '--extension', $x + $args
            if ($args[0] -eq 'launch') { $a[0], $a[1], $a[2] = 'launch', '--extension', $x }
        }
        if ($args -match '[\\r\\n]' -and $e -match '\\.(bat|cmd)$') {
            $d = Split-Path $e
            $e = if ([IO.File]::ReadAllText($e) -match 'dp0%?\\\\([^"]*@oh-my-pi\\\\[^"]+)"' -and
                [IO.File]::Exists(($j = "$d/$($Matches[1])"))) {
                @(Get-Command "$d/bun.exe", bun.exe, "$d/node_modules/bun/bin/bun.exe" -Type Application -ea 0)[0].Source
            }
            $a = @($j) + $a
        }
        if ($e) {
            $a = @(__TopoEscapeNativeArgs $e $a)
            $global:LASTEXITCODE = 1
            if ($MyInvocation.ExpectingInput) { $input | & $e @a } else { & $e @a }
            $global:__ox = $LASTEXITCODE
        } else {
            $global:__ox = $global:LASTEXITCODE = 127
            Write-Error "omp not found, or its batch file cuts multi-line prompts"
        }
    }
}
`
}
