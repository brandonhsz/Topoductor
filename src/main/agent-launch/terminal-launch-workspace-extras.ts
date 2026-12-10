import type { TuiAgent } from '../../shared/agent-launch/catalog/tui-agent'
import type { AgentStartupShell } from '../../shared/agent-launch/startup/tui-agent-startup-shell'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { brainLaunchInstructions, type BrainLaunchStore } from '../brain/brain-launch-instructions'
import { harnessTerminalInstructions } from '../harness/harness-terminal-launch'
import { applyTopoMcpToTerminalLaunch } from '../mcp/topo-mcp-launch'
import {
  applyInstructionsToTerminalLaunch,
  takesTerminalInstructions
} from './terminal-launch-instructions'
import { repoForAgentWorkspace } from './trust/agent-workspace-trust-spawn'

/** What a workspace adds to a terminal agent's launch: its Topo MCP servers, its Harness flow and
 *  the owner's second brain. */
export async function applyWorkspaceExtrasToTerminalLaunch(args: {
  agent: TuiAgent
  settings: Pick<GlobalSettings, 'topoMcpServers'> | undefined
  worktreeId: string | undefined
  store: (Parameters<typeof repoForAgentWorkspace>[1] & BrainLaunchStore) | undefined
  paneKey: string | null | undefined
  cwd: string | undefined
  command: string
  env: Record<string, string> | undefined
  shell: AgentStartupShell
}): Promise<{ command: string; env: Record<string, string> | undefined }> {
  const userDataPath = getAppEnvironment().getPath('userData')
  const mcp = await applyTopoMcpToTerminalLaunch({
    agent: args.agent,
    settings: args.settings,
    repo: repoForAgentWorkspace(args.worktreeId, args.store),
    userDataPath,
    cwd: args.cwd,
    command: args.command,
    env: args.env,
    shell: args.shell
  })
  if (!args.worktreeId || !takesTerminalInstructions(args.agent)) {
    return mcp
  }
  const command = await applyInstructionsToTerminalLaunch({
    agent: args.agent,
    workspaceId: args.worktreeId,
    userDataPath,
    command: mcp.command,
    shell: args.shell,
    sections: [
      harnessTerminalInstructions(args.worktreeId, args.paneKey ?? null),
      await brainLaunchInstructions(args.worktreeId, args.store ?? {})
    ]
  })
  return { command, env: mcp.env }
}
