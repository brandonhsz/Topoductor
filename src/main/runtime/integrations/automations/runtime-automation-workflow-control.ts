import type { AutomationOwnerPrecondition } from '../../../../shared/automations/ownership/automation-owner-precondition'
import type { AutomationRun } from '../../../../shared/automations/history/automation-run'
import { WorkflowAutomationService } from '../../../automations/workflow/workflow-automation-service'
import type { RuntimeAutomationController } from './runtime-automation-controller'

/** Resume, cancel or approve one run of `automationId` under its owner fence. */
export async function controlAutomationWorkflowRun(
  controller: Pick<RuntimeAutomationController, 'assertOwner' | 'service'>,
  automationId: string,
  expectedOwner: AutomationOwnerPrecondition | undefined,
  action: (service: WorkflowAutomationService) => Promise<AutomationRun>
): Promise<AutomationRun> {
  controller.assertOwner(automationId, expectedOwner, 'execute')
  const service = controller.service
  if (!(service instanceof WorkflowAutomationService)) {
    throw new Error('runtime_unavailable')
  }
  return await action(service)
}
