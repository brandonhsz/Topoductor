import { resolveAgentStartupPlanInputs } from '../../../../../../shared/agent-launch/startup/agent-startup-plan-inputs'
import { buildAgentStartupPlan } from '../../../../../../shared/agent-launch/startup/tui-agent-startup'
import type { AgentStartupShell } from '../../../../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { buildAiVaultResumeCommand } from '../../../../../../shared/ai-vault/resume/ai-vault-resume-command'
import type {
  AiVaultResumeLaunchSettings,
  AiVaultResumeStartup
} from '../../../../../../shared/ai-vault/resume/ai-vault-resume-startup'
import { isAntigravityReferenceSession } from '../../../../../../shared/antigravity-session-origin'
import { canResumeAiVaultSessionOnTarget } from '../../../../../../shared/ai-vault/resume/ai-vault-resume-target'
import {
  getAiVaultResumeWorkspaceExecutionHostId,
  getAiVaultResumeWorkspaceTargetStatus
} from './ai-vault-resume-target'
import { getAiVaultResumeWorkspaceWslDistro } from './ai-vault-resume-shell'
import type { buildAiVaultResumeStartupForWorktree } from './ai-vault-resume-command'

/** References are fresh launches, so preserve normal model arguments and environment. */
export function buildAntigravityReferenceStartup(args: {
  session: { sessionId: string; filePath?: string }
  cwd: string | null
  platform: NodeJS.Platform
  shell?: AgentStartupShell
  commandOverride?: string | null
  settings?: AiVaultResumeLaunchSettings | null
}): AiVaultResumeStartup | null {
  const plan = buildAgentStartupPlan({
    ...resolveAgentStartupPlanInputs({
      agent: 'antigravity',
      platform: args.platform,
      shell: args.shell,
      isRemote: false,
      settings: {
        ...args.settings,
        agentCmdOverrides: {
          ...args.settings?.agentCmdOverrides,
          ...(args.commandOverride?.trim() ? { antigravity: args.commandOverride } : {})
        }
      }
    }),
    prompt: '',
    allowEmptyPromptLaunch: true
  })
  if (!plan) {
    return null
  }
  return {
    command: buildAiVaultResumeCommand({
      agent: 'antigravity',
      sessionId: args.session.sessionId,
      resumeFilePath: args.session.filePath,
      cwd: args.cwd,
      platform: args.platform,
      shell: args.shell,
      commandOverride: plan.launchCommand
    }),
    ...(plan.env ? { env: plan.env } : {}),
    launchConfig: plan.launchConfig
  }
}

export function assertAntigravityReferenceTarget(
  args: Parameters<typeof buildAiVaultResumeStartupForWorktree>[0]
): void {
  const workspaceId = args.worktreeId ?? args.state.activeWorktreeId
  if (
    isAntigravityReferenceSession(args.session) &&
    !canResumeAiVaultSessionOnTarget({
      sessionFilePath: args.session.filePath,
      sessionExecutionHostId: args.session.executionHostId,
      targetStatus: getAiVaultResumeWorkspaceTargetStatus(args.state, workspaceId),
      targetExecutionHostId: getAiVaultResumeWorkspaceExecutionHostId(args.state, workspaceId),
      targetWslDistro: getAiVaultResumeWorkspaceWslDistro(args.state, workspaceId)
    })
  ) {
    throw new Error(
      'The Antigravity transcript belongs to a different execution host or WSL distro.'
    )
  }
}
