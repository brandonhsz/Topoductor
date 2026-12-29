import type { AutomationOwnerPrecondition } from '../../../../shared/automations/ownership/automation-owner-precondition'
import type { AutomationRun } from '../../../../shared/automations/history/automation-run'
import type { AutomationQueueStatus } from '../../../../shared/automations/queue/automation-queue-types'
import type { AutomationQueueStore } from '../../../automations/automation-queue-store'
import {
  describeHeldAutomationQueue,
  heldAutomationQueue,
  stopHeldAutomationQueueFlow
} from '../../workspaces/persisted-surfaces/automation-queue-operations'
import type { RuntimeAutomationController } from './runtime-automation-controller'
import type { RuntimeAutomationCommands } from './runtime-automation-commands'
import { controlAutomationWorkflowRun } from './runtime-automation-workflow-control'

type RunControl = (
  automationId: string,
  runId: string,
  expectedOwner?: AutomationOwnerPrecondition
) => Promise<AutomationRun>

export type RuntimeAutomationSurfaces = RuntimeAutomationCommands & RuntimeAutomationWorkflowSurface

/** Workflow run controls and the automation work queue the runtime answers beside its automation API. */
export type RuntimeAutomationWorkflowSurface = {
  resumeAutomationRun: RunControl
  stopAutomationRun: RunControl
  approveAutomationRun(
    automationId: string,
    runId: string,
    choice: string,
    expectedOwner?: AutomationOwnerPrecondition
  ): Promise<AutomationRun>
  describeAutomationQueue(id: string): Promise<AutomationQueueStatus>
  automationQueue(id: string): AutomationQueueStore
  stopAutomationQueueFlow(id: string, flowId: string): Promise<{ stopped: boolean }>
}

export function runtimeAutomationWorkflowCommands(
  controller: RuntimeAutomationController,
  automations: Pick<RuntimeAutomationCommands, 'showRun'>
): RuntimeAutomationWorkflowSurface {
  const control =
    (action: (runId: string) => (service: WorkflowService) => Promise<AutomationRun>): RunControl =>
    (automationId, runId, expectedOwner) => {
      // Throws for a run this automation does not have, before anything changes.
      automations.showRun(automationId, runId, expectedOwner)
      return controlAutomationWorkflowRun(controller, automationId, expectedOwner, action(runId))
    }
  return {
    resumeAutomationRun: control((runId) => (service) => service.workflow.resume(runId)),
    stopAutomationRun: control((runId) => (service) => service.workflow.cancel(runId)),
    approveAutomationRun: (automationId, runId, choice, expectedOwner) =>
      control((id) => (service) => service.workflow.approve(id, choice))(
        automationId,
        runId,
        expectedOwner
      ),
    describeAutomationQueue: (id) => describeHeldAutomationQueue(controller, id),
    automationQueue: (id) => heldAutomationQueue(controller, id),
    stopAutomationQueueFlow: (id, flowId) => stopHeldAutomationQueueFlow(controller, id, flowId)
  }
}

type WorkflowService = Parameters<Parameters<typeof controlAutomationWorkflowRun>[3]>[0]
