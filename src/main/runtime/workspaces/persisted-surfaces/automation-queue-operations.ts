import {
  getAutomationQueueStore,
  type AutomationQueueStore
} from '../../../automations/automation-queue-store'
import { getHarnessRunService } from '../../../harness/harness-run-registry'
import type { AutomationQueueStatus } from '../../../../shared/automations/queue/automation-queue-types'
import type { RuntimeAutomationController } from '../../integrations/automations/runtime-automation-controller'
import { requireScheduler } from './automation-scheduler-availability'

/** Throws when this host does not hold the automation, so a queue never outlives its owner. */
export function heldAutomationQueue(
  automation: RuntimeAutomationController,
  id: string
): AutomationQueueStore {
  automation.show(id)
  return getAutomationQueueStore()
}

export async function describeHeldAutomationQueue(
  automation: RuntimeAutomationController,
  id: string
): Promise<AutomationQueueStatus> {
  const queue = heldAutomationQueue(automation, id)
  return await requireScheduler(automation.scheduler).work.describeQueue(id, {
    items: await queue.list(id),
    taken: await queue.taken(id)
  })
}

export async function stopHeldAutomationQueueFlow(
  automation: RuntimeAutomationController,
  id: string,
  flowId: string
): Promise<{ stopped: boolean }> {
  automation.show(id)
  const run = await requireScheduler(automation.scheduler).work.findFlow(id, flowId)
  const harness = getHarnessRunService()
  if (!run || !harness) {
    throw new Error('Flow not found for this automation.')
  }
  harness.stop(run.id)
  return { stopped: true }
}
