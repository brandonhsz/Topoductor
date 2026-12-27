import { buildPosixFormHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import { TOPO_AGENT_HOOKS_DISABLED_ENV } from '../../shared/agent-hook-listener/transport/agent-hook-suppression-env'
import { buildPosixScrubSafeEnvRestoreLines } from '../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { buildWindowsAgentHookPostCommand } from '../agent-hooks/installation/commands/windows-agent-hook-post-command'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildPosixHookPayloadCapture,
  buildPosixHookSpoolLines,
  buildWindowsCmdPaneEarlyExitLine,
  buildWindowsHookCoordinateGuardLines
} from '../agent-hooks/installation/scripts/hook-stdin-contract'

export type CommandCodeManagedScriptTarget = 'local' | 'posix'

export function buildCommandCodeManagedScript(
  target: CommandCodeManagedScriptTarget = 'local'
): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      buildWindowsCmdPaneEarlyExitLine(),
      `if "%${TOPO_AGENT_HOOKS_DISABLED_ENV}%"=="1" exit /b 0`,
      // The pane may still carry a port and token from before Topo restarted.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      'if "%TOPO_AGENT_HOOK_TOKEN%"=="" if not "%TOPO_AGENT_HOOK_PORT%"=="" call :sourceEndpointByPort',
      ...buildWindowsHookCoordinateGuardLines(),
      buildWindowsAgentHookPostCommand('command-code'),
      'exit /b 0',
      ':sourceEndpointByPort',
      'if not defined APPDATA exit /b 0',
      // CALL reparses arguments, so pass paths through variables and read the port without a child cmd.
      'set "TOPO_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\topo-dev\\agent-hooks"',
      'call :scanEndpointDir',
      // Per-worktree profiles live one level down; FOR /R needs a literal root.
      'if not defined TOPO_AGENT_HOOK_TOKEN if exist "%APPDATA%\\topo-dev-wt" for /d %%D in ("%APPDATA%\\topo-dev-wt\\*") do (',
      '  set "TOPO_COMMAND_CODE_ENDPOINT_DIR=%%~fD\\agent-hooks"',
      '  call :scanEndpointDir',
      ')',
      'set "TOPO_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\topo\\agent-hooks"',
      'call :scanEndpointDir',
      'exit /b 0',
      ':scanEndpointDir',
      'if defined TOPO_AGENT_HOOK_TOKEN exit /b 0',
      'if exist "%TOPO_COMMAND_CODE_ENDPOINT_DIR%" for /r "%TOPO_COMMAND_CODE_ENDPOINT_DIR%" %%F in (endpoint.cmd) do if exist "%%~fF" (',
      '  set "TOPO_COMMAND_CODE_ENDPOINT_FILE=%%~fF"',
      // A candidate can be locked or disappear between enumeration and FOR /F.
      '  call :maybeSourceEndpoint 2>nul',
      ')',
      'exit /b 0',
      ':maybeSourceEndpoint',
      'if defined TOPO_AGENT_HOOK_TOKEN exit /b 0',
      'for /f "usebackq tokens=1,* delims==" %%K in ("%TOPO_COMMAND_CODE_ENDPOINT_FILE%") do if "%%K"=="set TOPO_AGENT_HOOK_PORT" if "%%L"=="%TOPO_AGENT_HOOK_PORT%" call "%%TOPO_COMMAND_CODE_ENDPOINT_FILE%%" 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    // Command Code strips TOKEN-named variables from hook env; pane identity survives.
    ...buildPosixScrubSafeEnvRestoreLines(),
    ...buildPosixHookPayloadCapture(),
    `if [ "\${${TOPO_AGENT_HOOKS_DISABLED_ENV}:-}" = 1 ]; then exit 0; fi`,
    ...buildPosixHookSpoolLines('command-code'),
    '__topo_read_ancestor_var() {',
    '  __topo_name="$1"',
    '  __topo_pid="${PPID:-}"',
    '  while [ -n "$__topo_pid" ] && [ "$__topo_pid" != "0" ] && [ "$__topo_pid" != "1" ]; do',
    '    __topo_env=""',
    '    if [ -r "/proc/$__topo_pid/environ" ]; then',
    '      __topo_env=$(tr "\\000" "\\n" < "/proc/$__topo_pid/environ" 2>/dev/null)',
    '    fi',
    '    if [ -z "$__topo_env" ]; then',
    '      __topo_env=$(ps eww -p "$__topo_pid" -o command= 2>/dev/null | tr " " "\\n")',
    '    fi',
    // A scrubbed hook may recover identity, but must never cross a background launch.
    `    if printf '%s\\n' "$__topo_env" | grep -qx '${TOPO_AGENT_HOOKS_DISABLED_ENV}=1'; then return 1; fi`,
    '    __topo_value=$(printf "%s\\n" "$__topo_env" | sed -n "s/^${__topo_name}=//p" | head -n 1)',
    '    if [ -n "$__topo_value" ]; then',
    '      printf "%s\\n" "$__topo_value"',
    '      return 0',
    '    fi',
    '    __topo_pid=$(ps -o ppid= -p "$__topo_pid" 2>/dev/null | tr -d " ")',
    '  done',
    '  return 1',
    '}',
    '__topo_fill_token_from_ancestor() {',
    '  __topo_value=$(__topo_read_ancestor_var TOPO_AGENT_HOOK_TOKEN) || return 0',
    '  [ -n "$__topo_value" ] && export "TOPO_AGENT_HOOK_TOKEN=$__topo_value"',
    '}',
    '__topo_endpoint_value() {',
    '  __topo_endpoint_name="$1"',
    '  __topo_endpoint_path="$2"',
    '  sed -n "s/^${__topo_endpoint_name}=//p" "$__topo_endpoint_path" 2>/dev/null | head -n 1',
    '}',
    '__topo_fill_from_endpoint_file() {',
    '  __topo_endpoint_path="$1"',
    '  [ -r "$__topo_endpoint_path" ] || return 0',
    '  __topo_endpoint_port=$(__topo_endpoint_value TOPO_AGENT_HOOK_PORT "$__topo_endpoint_path")',
    '  if [ -n "${TOPO_AGENT_HOOK_PORT:-}" ] && [ -n "$__topo_endpoint_port" ] && [ "$__topo_endpoint_port" != "$TOPO_AGENT_HOOK_PORT" ]; then',
    '    if [ "$__topo_endpoint_path" = "${TOPO_AGENT_HOOK_ENDPOINT:-}" ]; then TOPO_AGENT_HOOK_ENDPOINT=; fi',
    '    return 0',
    '  fi',
    '  for __topo_endpoint_name in TOPO_AGENT_HOOK_PORT TOPO_AGENT_HOOK_TOKEN TOPO_AGENT_HOOK_ENV TOPO_AGENT_HOOK_VERSION; do',
    '    eval "__topo_current=\\${$__topo_endpoint_name:-}"',
    '    [ -z "$__topo_current" ] || continue',
    '    __topo_endpoint_value=$(__topo_endpoint_value "$__topo_endpoint_name" "$__topo_endpoint_path")',
    '    [ -n "$__topo_endpoint_value" ] && export "$__topo_endpoint_name=$__topo_endpoint_value"',
    '  done',
    '}',
    'if [ -n "$TOPO_AGENT_HOOK_ENDPOINT" ] && [ -r "$TOPO_AGENT_HOOK_ENDPOINT" ]; then',
    '  __topo_fill_from_endpoint_file "$TOPO_AGENT_HOOK_ENDPOINT"',
    'fi',
    '# Recover stripped token metadata by matching the preserved loopback port.',
    'if [ -z "$TOPO_AGENT_HOOK_TOKEN" ] && [ -n "$TOPO_AGENT_HOOK_PORT" ]; then',
    '  for endpoint in \\',
    '    "$HOME/Library/Application Support/topo-dev/agent-hooks"/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/topo-dev/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/topo-dev/agent-hooks"/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/topo-dev/agent-hooks/endpoint.env" \\',
    '    "$HOME/Library/Application Support/topo-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/topo-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/topo/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/topo/agent-hooks/endpoint.env"; do',
    '    [ -r "$endpoint" ] || continue',
    '    endpoint_port=$(sed -n "s/^TOPO_AGENT_HOOK_PORT=//p" "$endpoint" | head -n 1)',
    '    if [ "$endpoint_port" = "$TOPO_AGENT_HOOK_PORT" ]; then',
    '      __topo_fill_from_endpoint_file "$endpoint"',
    '      TOPO_AGENT_HOOK_ENDPOINT="$endpoint"',
    '      break',
    '    fi',
    '  done',
    'fi',
    // Last resort for hosts without an endpoint file: read only the token from the parent TUI.
    'if [ -z "$TOPO_AGENT_HOOK_TOKEN" ] && [ -n "$TOPO_PANE_KEY" ] && [ -n "$TOPO_AGENT_HOOK_PORT" ]; then',
    '  TOPO_AGENT_HOOK_ENDPOINT=',
    '  __topo_fill_token_from_ancestor',
    'fi',
    'if [ -z "$TOPO_AGENT_HOOK_PORT" ] || [ -z "$TOPO_AGENT_HOOK_TOKEN" ] || [ -z "$TOPO_PANE_KEY" ]; then',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    // Bound stalled posts and keep payloads and tokens off curl argv.
    ...buildPosixFormHookPostCommand({
      pathname: '/hook/command-code',
      includeLaunchToken: true,
      dataUrlencodeFields: [
        'paneKey=${TOPO_PANE_KEY}',
        'tabId=${TOPO_TAB_ID}',
        'worktreeId=${TOPO_WORKTREE_ID}',
        'env=${TOPO_AGENT_HOOK_ENV}',
        'version=${TOPO_AGENT_HOOK_VERSION}'
      ],
      suffix: ' >/dev/null 2>&1 || spool_hook_event'
    }),
    'exit 0',
    ''
  ].join('\n')
}
