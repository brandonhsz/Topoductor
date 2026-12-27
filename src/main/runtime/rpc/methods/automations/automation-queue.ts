import { defineMethod } from '../../core'
import {
  AutomationQueueAdd,
  AutomationQueueItemTarget,
  AutomationQueueMove,
  AutomationQueueStopFlow,
  AutomationQueueTarget
} from '../../../../../shared/rpc-contract/automation-queue-params'

export const AUTOMATION_QUEUE_METHODS = [
  defineMethod({
    name: 'automation.queue.list',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: AutomationQueueTarget,
    handler: async (params, { runtime }) => ({
      items: await runtime.automationQueue(params.id).list(params.id)
    })
  }),
  defineMethod({
    name: 'automation.queue.add',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: AutomationQueueAdd,
    handler: async ({ id, index, ...item }, { runtime }) => {
      const queue = runtime.automationQueue(id)
      const added = await queue.add(id, item, index)
      runtime.parts.events.notifyAutomationsChanged({ reason: 'definition' })
      return { item: added }
    }
  }),
  defineMethod({
    name: 'automation.queue.remove',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: AutomationQueueItemTarget,
    handler: async (params, { runtime }) => {
      const removed = await runtime.automationQueue(params.id).remove(params.id, params.itemId)
      runtime.parts.events.notifyAutomationsChanged({ reason: 'definition' })
      return { removed, itemId: params.itemId }
    }
  }),
  defineMethod({
    name: 'automation.queue.move',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: AutomationQueueMove,
    handler: async (params, { runtime }) => {
      const items = await runtime
        .automationQueue(params.id)
        .move(params.id, params.itemId, params.index)
      runtime.parts.events.notifyAutomationsChanged({ reason: 'definition' })
      return { items }
    }
  }),
  defineMethod({
    name: 'automation.queue.next',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: AutomationQueueTarget,
    handler: async (params, { runtime }) => {
      const item = await runtime.automationQueue(params.id).next(params.id)
      if (item) {
        runtime.parts.events.notifyAutomationsChanged({ reason: 'definition' })
      }
      return { item }
    }
  }),
  defineMethod({
    name: 'automation.queue.status',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: AutomationQueueTarget,
    handler: async (params, { runtime }) => ({
      status: await runtime.describeAutomationQueue(params.id)
    })
  }),
  defineMethod({
    name: 'automation.queue.stopFlow',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: AutomationQueueStopFlow,
    handler: (params, { runtime }) => runtime.stopAutomationQueueFlow(params.id, params.flowId)
  })
]
