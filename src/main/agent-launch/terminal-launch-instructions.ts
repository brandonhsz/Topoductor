import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TuiAgent } from '../../shared/agent-launch/catalog/tui-agent'
import { withCodexArgs } from '../../shared/agent-launch/startup/tui-agent-launch-command'
import type { AgentStartupShell } from '../../shared/agent-launch/startup/tui-agent-startup-shell'
import { withClaudeOption } from '../../shared/agent-launch/startup/claude-plugin-dir-launch'

/** Whether a terminal agent takes system instructions at launch; others learn from Topo's skills. */
export function takesTerminalInstructions(agent: TuiAgent): boolean {
  return agent === 'claude' || agent === 'claude-agent-teams' || agent === 'codex'
}

/** System instructions for a terminal agent, joined into one: Claude from a file, Codex as config.
 *  Each takes a single value, so every source (Harness, the second brain) must come through here. */
export async function applyInstructionsToTerminalLaunch(args: {
  agent: TuiAgent
  /** Names the Claude file: one per workspace. */
  workspaceId: string
  userDataPath: string
  command: string
  shell: AgentStartupShell
  sections: readonly (string | null)[]
}): Promise<string> {
  const instructions = args.sections.filter(Boolean).join('\n\n')
  if (!instructions || !takesTerminalInstructions(args.agent)) {
    return args.command
  }
  if (args.agent === 'codex') {
    return withCodexArgs(
      args.command,
      ['-c', `developer_instructions=${JSON.stringify(instructions)}`],
      args.shell
    )
  }
  const folder = join(args.userDataPath, 'harness-instructions')
  const file = join(
    folder,
    `${createHash('sha256').update(args.workspaceId).digest('hex').slice(0, 16)}.md`
  )
  await mkdir(folder, { recursive: true })
  await writeFile(file, instructions, 'utf8')
  return withClaudeOption(args.command, '--append-system-prompt-file', file, args.shell)
}
