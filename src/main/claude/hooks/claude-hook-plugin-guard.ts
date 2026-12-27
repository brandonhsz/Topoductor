import {
  CLAUDE_HOOK_PLUGIN_NAME,
  CLAUDE_MANAGED_HOOK_COMMAND_PATTERN,
  CLAUDE_MANAGED_HOOK_FINDSTR_PATTERNS
} from '../../../shared/agent-hook-listener/providers/claude/claude-hook-plugin'

// Claude reloads settings.json while it runs but keeps its plugins, so once Topo's hooks are back there
// both copies fire. Only the plugin's copy gets CLAUDE_PLUGIN_ROOT, and it leaves the event to the other.
// native/windows-agent-hook/src/plugin_copy.rs is the same rule for the .exe hook.

export function buildPosixClaudeHookPluginGuardLines(): string[] {
  return [
    'case "${CLAUDE_PLUGIN_ROOT-}" in',
    `  */${CLAUDE_HOOK_PLUGIN_NAME}) ! LC_ALL=C grep -qsE '${CLAUDE_MANAGED_HOOK_COMMAND_PATTERN}' "\${CLAUDE_CONFIG_DIR:-\${HOME-}/.claude}/settings.json" || exit 0 ;;`,
    'esac'
  ]
}

export function buildWindowsClaudeHookPluginGuardLines(): string[] {
  const patterns = CLAUDE_MANAGED_HOOK_FINDSTR_PATTERNS.map((pattern) => `/C:"${pattern}"`)
  return [
    // cmd misparses a `%NAME:~-n%` line when NAME is undefined.
    'if not defined CLAUDE_PLUGIN_ROOT goto :topo_claude_hook_post',
    `if /i not "%CLAUDE_PLUGIN_ROOT:~-${CLAUDE_HOOK_PLUGIN_NAME.length}%"=="${CLAUDE_HOOK_PLUGIN_NAME}" goto :topo_claude_hook_post`,
    'set "TOPO_CLAUDE_HOOK_CONFIG=%USERPROFILE%\\.claude"',
    'if defined CLAUDE_CONFIG_DIR set "TOPO_CLAUDE_HOOK_CONFIG=%CLAUDE_CONFIG_DIR%"',
    // findstr garbles non-ASCII paths in its arguments, so it only gets the bare file name.
    'pushd "%TOPO_CLAUDE_HOOK_CONFIG%" 2>nul || goto :topo_claude_hook_post',
    `"%SystemRoot%\\System32\\findstr.exe" /R ${patterns.join(' ')} settings.json >nul 2>nul && (popd & exit /b 0)`,
    'popd',
    ':topo_claude_hook_post'
  ]
}
