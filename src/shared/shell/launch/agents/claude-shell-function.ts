import {
  TOPO_IMAGE_PROTOCOL_ENV,
  TOPO_IMAGE_PROTOCOL_VALUE
} from '../../../terminal/images/terminal-image-protocol'
import {
  CLAUDE_HOOK_PLUGIN_DIR_ENV,
  CLAUDE_MANAGED_HOOK_COMMAND_PATTERN
} from '../../../agent-hook-listener/providers/claude/claude-hook-plugin'

/**
 * Re-read account selection on every launch in Topo-routed panes with a real claude binary.
 * Missing/empty pointer restores the user's config; another pane override wins.
 * Create account homes without a login silently and unset CLAUDE_CODE_OAUTH_TOKEN on managed
 * profiles (via `env -u`, which clears readonly exports too) while preserving non-OAuth Anthropic
 * auth. Refuse nonabsolute pointers rather than run under the wrong account.
 *
 * Shell invariants kept out of the emitted script to preserve worker bundle budget:
 * - `typeset -f`: a user's own claude function wins; `command -v` prints bare names (`-x` checks cwd).
 * - Hook plugin: only attach when the config folder (by default `.claude` in the home Claude reads) has no Topo hooks yet; Windows paths split on `;`.
 * - WSL pointers start with `~/`, resolved against guest `$HOME`.
 * - `exec` + `unset -f`: keeps Claude leading the foreground group in bash (where `exec` only runs external binaries, not `command`) and avoids zsh function recursion or hijacking (`claude` or a user `env` such as grc).
 * - MSYS/Cygwin: exec Claude directly since exec of MSYS `env` orphans it from the pane tree; `command` (zsh: `posix_builtins`) turns a readonly error into the `env` fallback.
 * - `mkdir -p -m 700`: matches Topo's private credentials folder mode.
 */
export function getPosixClaudeShellFunction(): string {
  return `__topo_claude_binary="$(unalias claude 2>/dev/null || :; command -v claude 2>/dev/null || :)"
if ! typeset -f claude >/dev/null 2>&1 && [[ -n "\${__topo_claude_binary:-}" && -x "\${__topo_claude_binary}" ]] &&
   [[ -n "\${TOPO_CLAUDE_PROFILE_POINTER:-}" || -n "\${${CLAUDE_HOOK_PLUGIN_DIR_ENV}:-}" || "\${${TOPO_IMAGE_PROTOCOL_ENV}:-}" == '${TOPO_IMAGE_PROTOCOL_VALUE}' ]]; then
  function __topo_claude_hook_plugin {
    local __topo_plugin="\${${CLAUDE_HOOK_PLUGIN_DIR_ENV}:-}" __topo_sep=':' __topo_config="\${HOME:-}"
    __topo_claude_plugins=
    case "$__topo_plugin" in [A-Za-z]:*) __topo_sep=';' __topo_config="\${USERPROFILE:-$__topo_config}" ;; esac
    __topo_config="\${1:-$__topo_config/.claude}"
    [ "$__topo_config" != "\${TOPO_CLAUDE_INJECTED_CONFIG_DIR:-}" ] && [ -n "$__topo_plugin" ] || return 0
    case "$__topo_sep\${CLAUDE_CODE_PLUGIN_DIRS:-}$__topo_sep" in *"$__topo_sep$__topo_plugin$__topo_sep"*) return 0 ;; esac
    [ -f "$__topo_plugin/hooks/hooks.json" ] || return 0
    ! grep -qsE '${CLAUDE_MANAGED_HOOK_COMMAND_PATTERN}' "$__topo_config/settings.json" || return 0
    __topo_claude_plugins="\${CLAUDE_CODE_PLUGIN_DIRS:+$CLAUDE_CODE_PLUGIN_DIRS$__topo_sep}$__topo_plugin"
  }
  function claude {
    local __topo_claude_home __topo_claude_pointer="\${TOPO_CLAUDE_PROFILE_POINTER:-}" __topo_claude_plugins
    if [[ "\${${TOPO_IMAGE_PROTOCOL_ENV}:-}" == '${TOPO_IMAGE_PROTOCOL_VALUE}' && -z "\${CLAUDE_CODE_FORCE_TERMINAL_IMAGES+x}" ]]; then
      local -x CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1
    fi
    if [ -z "$__topo_claude_pointer" ]; then
      __topo_claude_hook_plugin "\${CLAUDE_CONFIG_DIR:-}"
      if [ -n "$__topo_claude_plugins" ]; then local -x CLAUDE_CODE_PLUGIN_DIRS="$__topo_claude_plugins"; fi
      command claude "$@"; return
    fi
    case "$__topo_claude_pointer" in '~/'*) __topo_claude_pointer="\${HOME:-}/\${__topo_claude_pointer#??}" ;; esac
    __topo_claude_home="$(cat "$__topo_claude_pointer" 2>/dev/null || :)"
    if [ -n "\${CLAUDE_CONFIG_DIR:-}" ] && [ "$CLAUDE_CONFIG_DIR" != "\${TOPO_CLAUDE_INJECTED_CONFIG_DIR:-}" ] &&
      { [ -z "\${TOPO_CLAUDE_USER_CONFIG_DIR:-}" ] || [ "\${CLAUDE_CONFIG_DIR%/}" != "\${TOPO_CLAUDE_USER_CONFIG_DIR%/}" ]; }; then
      __topo_claude_hook_plugin "$CLAUDE_CONFIG_DIR"
      if [ -n "$__topo_claude_plugins" ]; then local -x CLAUDE_CODE_PLUGIN_DIRS="$__topo_claude_plugins"; fi
      command claude "$@"; return
    fi
    if [ -z "$__topo_claude_home" ] && [ -n "\${CLAUDE_CONFIG_DIR:-}" ] && [ -n "\${TOPO_CLAUDE_USER_CONFIG_DIR:-}" ]; then
      __topo_claude_hook_plugin "$TOPO_CLAUDE_USER_CONFIG_DIR"
      ( unset TOPO_CLAUDE_INJECTED_CONFIG_DIR; export CLAUDE_CONFIG_DIR="$TOPO_CLAUDE_USER_CONFIG_DIR"
        [ -z "$__topo_claude_plugins" ] || export CLAUDE_CODE_PLUGIN_DIRS="$__topo_claude_plugins"; unset -f claude; exec claude "$@" ); return
    fi
    if [ -z "$__topo_claude_home" ]; then
      __topo_claude_hook_plugin ''
      ( unset CLAUDE_CONFIG_DIR TOPO_CLAUDE_INJECTED_CONFIG_DIR
        [ -z "$__topo_claude_plugins" ] || export CLAUDE_CODE_PLUGIN_DIRS="$__topo_claude_plugins"; unset -f claude; exec claude "$@" ); return
    fi
    case "$__topo_claude_home" in /*|[A-Za-z]:*) ;; *) return 1 ;; esac
    [ -d "$__topo_claude_home" ] || mkdir -p -m 700 -- "$__topo_claude_home" 2>/dev/null
    ( case "\${OSTYPE:-}" in msys*|cygwin*) [ -z "\${ZSH_VERSION:-}" ] || setopt posix_builtins
        command unset CLAUDE_CODE_OAUTH_TOKEN 2>/dev/null &&
          command export CLAUDE_CONFIG_DIR="$__topo_claude_home" TOPO_CLAUDE_INJECTED_CONFIG_DIR="$__topo_claude_home" 2>/dev/null &&
          { unset -f claude; exec claude "$@"; } ;; esac
      unset -f env 2>/dev/null || :; exec env -u CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR="$__topo_claude_home" TOPO_CLAUDE_INJECTED_CONFIG_DIR="$__topo_claude_home" claude "$@" )
  }
fi
unset __topo_claude_binary
`
}

/**
 * Leading newline separates the preceding codex fragment, which has no trailing newline.
 * Uses `command env` because a user `env` function (e.g. grc's) pipes stdout and puts Claude in --print mode.
 */
export function getFishClaudeShellFunction(): string {
  return `
set -l __topo_claude_type (type -t claude 2>/dev/null)
if test "$__topo_claude_type" = file; and begin; test -n "$TOPO_CLAUDE_PROFILE_POINTER"; or test -n "$${CLAUDE_HOOK_PLUGIN_DIR_ENV}"; or test "$${TOPO_IMAGE_PROTOCOL_ENV}" = '${TOPO_IMAGE_PROTOCOL_VALUE}'; end
  function __topo_claude_hook_plugin
    set -l plugin "$${CLAUDE_HOOK_PLUGIN_DIR_ENV}"
    set -l sep ':'
    set -l config "$HOME/.claude"
    if string match -qr '^[A-Za-z]:' -- "$plugin"
      set sep ';'
      test -n "$USERPROFILE"; and set config "$USERPROFILE/.claude"
    end
    test -n "$argv[1]"; and set config "$argv[1]"
    test "$config" != "$TOPO_CLAUDE_INJECTED_CONFIG_DIR"; and test -n "$plugin"; or return 0
    contains -- "$plugin" (string split -- $sep "$CLAUDE_CODE_PLUGIN_DIRS"); and return 0
    test -f "$plugin/hooks/hooks.json"; or return 0
    test -f "$config/settings.json"; and string match -qr -- '${CLAUDE_MANAGED_HOOK_COMMAND_PATTERN}' < "$config/settings.json"; and return 0
    if test -n "$CLAUDE_CODE_PLUGIN_DIRS"; echo "$CLAUDE_CODE_PLUGIN_DIRS$sep$plugin"; else; echo "$plugin"; end
  end
  function claude
    test "$${TOPO_IMAGE_PROTOCOL_ENV}" = '${TOPO_IMAGE_PROTOCOL_VALUE}'; and not set -q CLAUDE_CODE_FORCE_TERMINAL_IMAGES; and set -lx CLAUDE_CODE_FORCE_TERMINAL_IMAGES 1
    if test -z "$TOPO_CLAUDE_PROFILE_POINTER"
      set -l plugins (__topo_claude_hook_plugin "$CLAUDE_CONFIG_DIR")
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command claude $argv
      return $status
    end
    set -l pointer (string replace -r '^~/' "$HOME/" -- "$TOPO_CLAUDE_PROFILE_POINTER")
    set -l profile (cat "$pointer" 2>/dev/null)
    set -l own (string trim -r -c / -- "$TOPO_CLAUDE_USER_CONFIG_DIR")
    set -l current (string trim -r -c / -- "$CLAUDE_CONFIG_DIR")
    if test -n "$CLAUDE_CONFIG_DIR"; and test "$CLAUDE_CONFIG_DIR" != "$TOPO_CLAUDE_INJECTED_CONFIG_DIR"; and begin; test -z "$own"; or test "$current" != "$own"; end
      set -l plugins (__topo_claude_hook_plugin "$CLAUDE_CONFIG_DIR")
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command claude $argv
      return $status
    end
    if test -z "$profile"; and test -n "$CLAUDE_CONFIG_DIR"; and test -n "$TOPO_CLAUDE_USER_CONFIG_DIR"
      set -l plugins (__topo_claude_hook_plugin "$TOPO_CLAUDE_USER_CONFIG_DIR")
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command env -u TOPO_CLAUDE_INJECTED_CONFIG_DIR CLAUDE_CONFIG_DIR="$TOPO_CLAUDE_USER_CONFIG_DIR" claude $argv
      return $status
    end
    if test -z "$profile"
      set -l plugins (__topo_claude_hook_plugin '')
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command env -u CLAUDE_CONFIG_DIR -u TOPO_CLAUDE_INJECTED_CONFIG_DIR claude $argv
      return $status
    end
    if not string match -qr '^(/|[A-Za-z]:)' -- "$profile"
      return 1
    end
    test -d "$profile"; or mkdir -p -m 700 -- "$profile" 2>/dev/null
    command env -u CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR="$profile" TOPO_CLAUDE_INJECTED_CONFIG_DIR="$profile" claude $argv
  end
end
set -e __topo_claude_type
`
}

/**
 * PowerShell wrapper: normalizes Windows path separators when comparing user config dir,
 * preserves pane-local overrides, attaches Topo's hook plugin when absent, and restores env via
 * `Remove-Item` (on .NET 9+, setting `$null` writes `""` instead of deleting the env var).
 * A batch file ends its arguments at the first newline, so a multi-line prompt skips npm's `claude.cmd`
 * for the program it wraps.
 */
export function getPowerShellClaudeShellFunction(): string {
  return `if (($env:TOPO_CLAUDE_PROFILE_POINTER -or $env:${CLAUDE_HOOK_PLUGIN_DIR_ENV} -or $env:${TOPO_IMAGE_PROTOCOL_ENV} -ceq '${TOPO_IMAGE_PROTOCOL_VALUE}') -and
    (Get-Command claude -ea 0 | Select-Object -First 1 | Where-Object CommandType -in Application, ExternalScript)) {
function Global:claude {
    $names = @('CLAUDE_CONFIG_DIR', 'TOPO_CLAUDE_INJECTED_CONFIG_DIR', 'CLAUDE_CODE_FORCE_TERMINAL_IMAGES', 'CLAUDE_CODE_PLUGIN_DIRS', 'CLAUDE_CODE_OAUTH_TOKEN')
    $saved = @{}
    foreach ($name in $names) { $saved[$name] = [Environment]::GetEnvironmentVariable($name) }
    try {
        if ($env:${TOPO_IMAGE_PROTOCOL_ENV} -ceq '${TOPO_IMAGE_PROTOCOL_VALUE}' -and !(Test-Path Env:CLAUDE_CODE_FORCE_TERMINAL_IMAGES)) {
            $env:CLAUDE_CODE_FORCE_TERMINAL_IMAGES = '1'
        }
        $pointer = $env:TOPO_CLAUDE_PROFILE_POINTER
        $account = ''
        if ([IO.File]::Exists($pointer)) {
            $account = [IO.File]::ReadAllText($pointer).TrimEnd()
        }
        $own = ("$env:TOPO_CLAUDE_USER_CONFIG_DIR" -replace '/', '\\').TrimEnd('\\')
        if (!$pointer -or (
            $env:CLAUDE_CONFIG_DIR -and $env:CLAUDE_CONFIG_DIR -ne $env:TOPO_CLAUDE_INJECTED_CONFIG_DIR -and
            (!$own -or ("$env:CLAUDE_CONFIG_DIR" -replace '/', '\\').TrimEnd('\\') -ne $own))) {
        } elseif (!$account) {
            Remove-Item Env:TOPO_CLAUDE_INJECTED_CONFIG_DIR -ea 0
            if ($env:CLAUDE_CONFIG_DIR -and $env:TOPO_CLAUDE_USER_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR = $env:TOPO_CLAUDE_USER_CONFIG_DIR }
            else { Remove-Item Env:CLAUDE_CONFIG_DIR -ea 0 }
        } elseif (![IO.Path]::IsPathRooted($account)) {
            $global:LASTEXITCODE = 1
            return
        } else {
            if (![IO.Directory]::Exists($account)) { $null = New-Item -ItemType Directory -Path $account -Force -ea 0 }
            Remove-Item Env:CLAUDE_CODE_OAUTH_TOKEN -ea 0
            $env:CLAUDE_CONFIG_DIR = $account
            $env:TOPO_CLAUDE_INJECTED_CONFIG_DIR = $account
        }
        $plugin = $env:${CLAUDE_HOOK_PLUGIN_DIR_ENV}
        $config = ($env:CLAUDE_CONFIG_DIR, "$(($env:USERPROFILE, $HOME -match '.')[0])/.claude" -match '.')[0]
        $sep = [IO.Path]::PathSeparator
        $plugins = @("$env:CLAUDE_CODE_PLUGIN_DIRS".Split($sep) -match '.')
        if ($plugin -and $config -ne $env:TOPO_CLAUDE_INJECTED_CONFIG_DIR -and $plugins -notcontains $plugin -and
            [IO.File]::Exists("$plugin/hooks/hooks.json") -and
            !(Select-String -Quiet '${CLAUDE_MANAGED_HOOK_COMMAND_PATTERN}' -LiteralPath "$config/settings.json" -ea 0)) {
            $env:CLAUDE_CODE_PLUGIN_DIRS = ($plugins + $plugin) -join $sep
        }
        $exe = (Get-Command claude -CommandType Application,ExternalScript -ea Stop | Select-Object -First 1).Source
        if ($exe -match '\\.(bat|cmd)$' -and $args -match '[\\r\\n]') {
            $dir = Split-Path $exe
            $exe = "$dir/node_modules/@anthropic-ai/claude-code/bin/claude.exe", "$dir/claude.ps1" | Where-Object { [IO.File]::Exists($_) } | Select-Object -First 1
            if (!$exe) { throw "The claude batch file in $dir cuts multi-line prompts" }
        }
        $argv = @(__TopoEscapeNativeArgs $exe $args)
        if ($MyInvocation.ExpectingInput) { $input | & $exe @argv } else { & $exe @argv }
        $global:LASTEXITCODE = $LASTEXITCODE
    } catch { $global:LASTEXITCODE = 1; Write-Error $_ -ea Continue }
    finally {
        foreach ($name in $names) {
            if ($null -eq $saved[$name]) { Remove-Item -LiteralPath "Env:$name" -ea 0 }
            else { [Environment]::SetEnvironmentVariable($name, $saved[$name]) }
        }
    }
}
}
`
}
