/** Topo's Claude status hooks as a plugin folder, for a Claude whose config folder Topo never hooked. */
export const CLAUDE_HOOK_PLUGIN_DIR_ENV = 'TOPO_CLAUDE_HOOK_PLUGIN_DIR'

export const CLAUDE_HOOK_PLUGIN_NAME = 'topo-status-hooks'

// Base64 of the fixed `$ProgressPreference='SilentlyContinue'; ` lead every Topo -EncodedCommand hook starts with.
const TOPO_ENCODED_HOOK_LEAD =
  'JABQAHIAbwBnAHIAZQBzAHMAUAByAGUAZgBlAHIAZQBuAGMAZQA9ACcAUwBpAGwAZQBuAHQAbAB5AEMAbwBuAHQAaQBuAHUAZQAnADsA'

/** Matches any Topo-managed hook command in a settings file: script paths with either separator (JSON-escaped), the native .exe, encoded PowerShell. */
export const CLAUDE_MANAGED_HOOK_COMMAND_PATTERN = String.raw`\.topo.{1,2}agent-hooks|topo-agent-hook\.exe|-EncodedCommand ${TOPO_ENCODED_HOOK_LEAD}`
