import type { Automation } from '../automation-definition'
import { automationCanonicalLaunchSetup } from '../launch/automation-canonical-launch-setup'
import type { AutomationLaunchSetup } from '../launch/automation-launch-types'
import type { AutomationAgentStep } from './automation-workflow-steps'
import { automationReturnsInstruction } from './automation-step-returns'

function withStepAgent(
  automation: Automation,
  step: AutomationAgentStep,
  prompt: string
): Automation {
  const agentId = step.agentId ?? automation.agentId
  // Arguments and options are agent-specific, so another agent starts from its defaults.
  const inherited: AutomationLaunchSetup =
    agentId === automation.agentId ? automationCanonicalLaunchSetup(automation) : {}
  const launchSetup: AutomationLaunchSetup = {
    ...inherited,
    surface: 'chat',
    ...(step.model
      ? { launchPreferences: { ...inherited.launchPreferences, model: step.model } }
      : {})
  }
  const {
    launchSetup: _launchSetup,
    surface: _surface,
    launchPreferences: _launchPreferences,
    agentArgs: _agentArgs,
    extraAgentArgs: _extraAgentArgs,
    steps: _steps,
    ...base
  } = automation
  return {
    ...base,
    ...launchSetup,
    launchSetup,
    agentId,
    prompt
  }
}

/** What the ordinary dispatch launches for a workflow: its first step (which cannot reference earlier output). */
export function automationFirstStepLaunch(automation: Automation): Automation {
  const first = automation.steps?.[0]
  if (first?.kind !== 'agent') {
    return automation
  }
  const prompt = first.prompt + (first.returns ? automationReturnsInstruction(first.returns) : '')
  return withStepAgent(automation, first, prompt)
}

/** The automation as one later step launches it: in the run's workspace, with the step's agent, model and prompt. */
export function automationStepLaunchView(
  automation: Automation,
  step: AutomationAgentStep,
  input: { prompt: string; workspaceId: string; continueSession: boolean }
): Automation {
  return {
    ...withStepAgent(automation, step, input.prompt),
    workspaceMode: 'existing',
    workspaceId: input.workspaceId,
    reuseSession: input.continueSession
  }
}
