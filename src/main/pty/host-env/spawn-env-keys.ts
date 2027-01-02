import { TOPO_AGENT_SESSION_ID_ENV } from '../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { CLAUDE_HOOK_PLUGIN_DIR_ENV } from '../../../shared/agent-hook-listener/providers/claude/claude-hook-plugin'
import { TOPO_STRUCTURED_SESSION_ENV } from '../../../shared/agent-launch/environment/structured-session-marker'
import {
  TOPO_SCRUB_SAFE_LAUNCH_ENV,
  TOPO_SCRUB_SAFE_PANE_ENV
} from '../../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'

export const AGENT_HOOK_RUNTIME_ENV_KEYS = [
  'TOPO_AGENT_HOOK_PORT',
  'TOPO_AGENT_HOOK_TOKEN',
  'TOPO_AGENT_HOOK_ENV',
  'TOPO_AGENT_HOOK_VERSION',
  'TOPO_AGENT_HOOK_TRANSPORT',
  'TOPO_AGENT_HOOK_ENDPOINT',
  'TOPO_CUSTOM_HOOK_PATH',
  CLAUDE_HOOK_PLUGIN_DIR_ENV,
  // Remove the reverted inherited path still present in older PTYs (#2778).
  'TOPO_CLAUDE_AGENT_STATUS_SETTINGS'
] as const

export const AGENT_PANE_HOOK_ENV_KEYS = [
  'TOPO_PANE_KEY',
  'TOPO_TAB_ID',
  'TOPO_WORKTREE_ID',
  'TOPO_AGENT_LAUNCH_TOKEN',
  TOPO_SCRUB_SAFE_PANE_ENV,
  TOPO_SCRUB_SAFE_LAUNCH_ENV,
  ...AGENT_HOOK_RUNTIME_ENV_KEYS
] as const

// Inherited structured-session IDs would make every pane claim the parent orchestration caller.
export const TOPO_AGENT_SESSION_CALLER_ENV_KEYS = [
  TOPO_AGENT_SESSION_ID_ENV,
  TOPO_STRUCTURED_SESSION_ENV
] as const
