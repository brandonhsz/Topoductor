import { prepareClaudeTopoMcp, prepareCodexTopoMcp } from '../../../mcp/topo-mcp-launch'
import { repoForAgentWorkspace } from '../../../agent-launch/trust/agent-workspace-trust-spawn'
import { getAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import type { StructuredAgentSessionRuntimeDeps } from './structured-agent-session-runtime-contract'

/** Structured chats get the same Topo MCP servers as terminals of that agent in the workspace. */
export function structuredAgentTopoMcpDeps(
  requireStore: () => RuntimeStore
): Pick<StructuredAgentSessionRuntimeDeps, 'resolveClaudeTopoMcp' | 'resolveCodexTopoMcp'> {
  return {
    resolveClaudeTopoMcp: (workspaceId) =>
      prepareClaudeTopoMcp({
        agent: 'claude',
        settings: requireStore().getSettings(),
        repo: repoForAgentWorkspace(workspaceId, requireStore()),
        userDataPath: getAppEnvironment().getPath('userData')
      }),
    resolveCodexTopoMcp: (workspaceId) =>
      prepareCodexTopoMcp({
        settings: requireStore().getSettings(),
        repo: repoForAgentWorkspace(workspaceId, requireStore())
      })
  }
}
