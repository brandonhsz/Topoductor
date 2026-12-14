import type { Automation } from '../../../shared/automations/automation-definition'
import type {
  AutomationDispatchResult,
  AutomationRun
} from '../../../shared/automations/history/automation-run'
import type { AutomationAgentStep } from '../../../shared/automations/workflow/automation-workflow-steps'

export type AutomationWorkflowStepLaunchRequest = {
  automation: Automation
  run: AutomationRun
  step: AutomationAgentStep
  prompt: string
  /** Operation identity of this prompt; relaunching it after a restart must not send twice. */
  identity: { id: string; createdAt: number }
  /** Chat to send into (continueSession or a correction); null starts a fresh chat in the run's workspace. */
  previousSessionId: string | null
}

export type AutomationWorkflowStepLauncher = (
  request: AutomationWorkflowStepLaunchRequest
) => Promise<{ chatSessionId: string; workspaceId: string }>

export type AutomationWorkflowEngineDeps = {
  findRun: (runId: string) => AutomationRun | null
  readAutomation: (automationId: string) => Automation | null
  /** Durable write that bypasses watching and usage; for non-final transitions. */
  writeRun: (result: AutomationDispatchResult) => Promise<AutomationRun>
  /** The service's ordinary result path: starts watching dispatched runs and settles final ones. */
  settleRun: (result: AutomationDispatchResult) => Promise<AutomationRun>
  launchStep: AutomationWorkflowStepLauncher | null
  inLane: <T>(automationId: string, operation: () => Promise<T>) => Promise<T>
  notifyWaiting: (run: AutomationRun) => void
  now?: () => number
}
