import type { AutomationsChangedPayload } from '../../../../shared/runtime-client-events'
import type {
  AutomationOwnerPrecondition,
  AutomationDestination,
  AutomationUpdatePreconditions
} from '../../../../shared/automations/ownership/automation-owner-precondition'
import type { Automation } from '../../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../../shared/automations/history/automation-run'
import type {
  RuntimeAutomationCreateInput,
  RuntimeAutomationUpdateInput
} from '../../integrations/automations/runtime-automation-run-context'
import {
  automationChangePublications,
  type AutomationChangeSelector,
  type AutomationListResult
} from '../../../../shared/automations/ownership/automation-list-scope'
import type { AutomationService } from '../../../automations/service'
import {
  getAutomationQueueStore,
  type AutomationQueueStore
} from '../../../automations/automation-queue-store'
import { getHarnessRunService } from '../../../harness/harness-run-registry'
import type { AutomationQueueStatus } from '../../../../shared/automations/queue/automation-queue-types'
import { TopoRuntimeWithCrewOperations } from './crew-operations'

function requireScheduler(service: AutomationService | null): AutomationService {
  if (!service) {
    throw new Error('runtime_unavailable')
  }
  return service
}

export abstract class TopoRuntimeWithAutomationApiOperations extends TopoRuntimeWithCrewOperations {
  abstract notifyAutomationsChanged(payload?: AutomationsChangedPayload): void

  private readAutomationRuns<T>(
    automationId: string | undefined,
    expectedOwner: AutomationOwnerPrecondition | undefined,
    read: () => T
  ): T {
    if (expectedOwner && !automationId) {
      throw new Error('An expected owner requires an automation id.')
    }
    return this.automation.withExternalProbePriority(() => {
      if (automationId) {
        this.automation.assertOwner(automationId, expectedOwner, 'read')
      }
      return read()
    })
  }

  listAutomationRuns(
    automationId?: string,
    expectedOwner?: AutomationOwnerPrecondition
  ): AutomationRun[] {
    return this.readAutomationRuns(automationId, expectedOwner, () =>
      this.automation.listRuns(automationId)
    )
  }

  listAutomationRunsPage(
    automationId?: string,
    expectedOwner?: AutomationOwnerPrecondition,
    limit?: number,
    cursor?: string
  ) {
    return this.readAutomationRuns(automationId, expectedOwner, () =>
      this.automation.listRunsPage(automationId, limit, cursor)
    )
  }

  showAutomationRun(
    automationId: string,
    runId: string,
    expectedOwner?: AutomationOwnerPrecondition
  ): AutomationRun {
    const run = this.readAutomationRuns(automationId, expectedOwner, () =>
      this.automation.listRuns(automationId).find((entry) => entry.id === runId)
    )
    if (!run) {
      throw new Error('Automation run not found.')
    }
    return run
  }

  showAutomation(id: string, expectedOwner?: AutomationOwnerPrecondition): Automation {
    const automation = this.automation.show(id)
    this.automation.assertOwner(id, expectedOwner, 'read')
    return automation
  }

  protected automationChangeSelector(id: string): AutomationChangeSelector | null {
    return this.store?.automationChangeSelector?.(id) ?? null
  }

  /** A store that cannot name the affected host degrades to one unscoped authority event. */
  protected publishAutomationDefinitionChange(
    before: AutomationChangeSelector | null,
    after: AutomationChangeSelector | null
  ): void {
    for (const selector of automationChangePublications(before, after)) {
      this.notifyAutomationsChanged({ reason: 'definition', ...(selector ? { selector } : {}) })
    }
  }

  createAutomation(
    input: RuntimeAutomationCreateInput,
    destination?: AutomationDestination
  ): Promise<Automation> {
    return this.automation.withExternalProbePriority(() =>
      this.automation.create(input, destination).then((automation) => {
        const selector = this.automationChangeSelector(automation.id)
        this.publishAutomationDefinitionChange(selector, selector)
        return automation
      })
    )
  }

  updateAutomation(
    id: string,
    updates: RuntimeAutomationUpdateInput,
    options?: AutomationUpdatePreconditions
  ): Promise<Automation> {
    return this.automation.withExternalProbePriority(() => {
      const source = this.automationChangeSelector(id)
      return this.automation.update(id, updates, options).then((automation) => {
        this.publishAutomationDefinitionChange(source, this.automationChangeSelector(automation.id))
        return automation
      })
    })
  }

  deleteAutomation(
    id: string,
    expectedOwner?: AutomationOwnerPrecondition
  ): Promise<{ removed: boolean; id: string }> {
    return this.automation.withExternalProbePriority(() => {
      const selector = this.automationChangeSelector(id)
      return this.automation.delete(id, expectedOwner).then(async (result) => {
        this.publishAutomationDefinitionChange(selector, selector)
        await getAutomationQueueStore().forget(id)
        return result
      })
    })
  }

  runAutomationNow(
    id: string,
    expectedOwner?: AutomationOwnerPrecondition
  ): Promise<AutomationRun> {
    return this.automation.withExternalProbePriority(() =>
      this.automation.runNow(id, expectedOwner)
    )
  }

  listAutomationsForScope(params = {}): AutomationListResult {
    return this.automation.withExternalProbePriority(() => this.automation.listForScope(params))
  }

  async describeAutomationQueue(id: string): Promise<AutomationQueueStatus> {
    const queue = this.automationQueue(id)
    return await requireScheduler(this.automation.scheduler).work.describeQueue(id, {
      items: await queue.list(id),
      taken: await queue.taken(id)
    })
  }

  /** Throws when this host does not hold the automation, so a queue never outlives its owner. */
  automationQueue(id: string): AutomationQueueStore {
    this.automation.show(id)
    return getAutomationQueueStore()
  }

  async stopAutomationQueueFlow(id: string, flowId: string): Promise<{ stopped: boolean }> {
    this.automation.show(id)
    const run = await requireScheduler(this.automation.scheduler).work.findFlow(id, flowId)
    const harness = getHarnessRunService()
    if (!run || !harness) {
      throw new Error('Flow not found for this automation.')
    }
    harness.stop(run.id)
    return { stopped: true }
  }

  automationOwnerPrecondition(id: string): AutomationOwnerPrecondition | null {
    return this.automation.ownerPrecondition(id)
  }

  setAutomationService(service: AutomationService): void {
    this.automation.setService(service)
  }

  releaseFinishedAutomationRunTerminals(): Promise<number> {
    return this.automation.releaseFinishedRunTerminals()
  }
}
