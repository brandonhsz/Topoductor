// Import first in test and build entry points: a shell inside Topo names the running app's profile, hook server and pane.
// Values a test or smoke sets for its own child are added later, so they survive. TOPO_BACKGROUND_LAUNCH must stay.
const LIVE_TOPO_PREFIXES = [
  'TOPO_AGENT_HOOK_',
  'TOPO_AGENT_LAUNCH',
  'TOPO_AGENT_SESSION_',
  'TOPO_AGENT_TEAMS_',
  'TOPO_RUNTIME_SOURCE_'
]
const LIVE_TOPO_VARIABLES = new Set([
  'TOPO_USER_DATA',
  'TOPO_USER_DATA_PATH',
  'TOPO_DEV_USER_DATA_PATH',
  'TOPO_APP_RESOURCES_PATH',
  'TOPO_CLI_COMMAND',
  'TOPO_CLI_BIN_DIR',
  'TOPO_ENVIRONMENT',
  'TOPO_PAIRING_CODE',
  'TOPO_REMOTE_PAIRING',
  'TOPO_BOT_TOOLS_TOKEN',
  'TOPO_MCP_TOKEN',
  'TOPO_STRUCTURED_SESSION',
  'TOPO_TERMINAL_HANDLE',
  'TOPO_AGENT_PANE',
  'TOPO_PANE_KEY',
  'TOPO_TAB_ID',
  'TOPO_WORKTREE_ID',
  'TOPO_WORKSPACE_ID',
  'TOPO_SHELL_READY_ROOT',
  'TOPO_ATTRIBUTION_SHIM_DIR',
  'TOPO_HISTFILE',
  'TOPO_CODEX_HOME',
  'TOPO_CLAUDE_CONFIG_DIR',
  'TOPO_CLAUDE_AGENT_VIEW_PLUGIN_DIR',
  'TOPO_CLAUDE_HOOK_PLUGIN_DIR',
  'TOPO_CLAUDE_PROFILE_POINTER',
  'TOPO_OPENCODE_CONFIG_DIR',
  'TOPO_MIMOCODE_CONFIG_DIR'
])
// Topo aims these at its own folder, but users set them too; drop only the ones inside it.
const SHARED_VARIABLES = [
  'CODEX_HOME',
  'OPENCODE_CONFIG_DIR',
  'MIMOCODE_CONFIG_DIR',
  'PI_CODING_AGENT_DIR',
  'CLAUDE_CODE_PLUGIN_DIRS',
  'HISTFILE'
]

const liveFolders = [process.env.TOPO_USER_DATA, process.env.TOPO_USER_DATA_PATH].filter(Boolean)
for (const name of SHARED_VARIABLES) {
  if (liveFolders.some((folder) => process.env[name]?.includes(folder))) {
    delete process.env[name]
  }
}
for (const name of Object.keys(process.env)) {
  const key = name.toUpperCase()
  if (LIVE_TOPO_VARIABLES.has(key) || LIVE_TOPO_PREFIXES.some((prefix) => key.startsWith(prefix))) {
    delete process.env[name]
  }
}
