import type { Store } from '../persistence/loading-store/store'
import type {
  AutomationDispatchResult,
  AutomationRun
} from '../../shared/automations/history/automation-run'
import { AutomationService } from './service'
import { AutomationWorkflowEngine } from './automation-workflow-engine'
import type { AutomationWorkflowStepLaunchRequest } from './automation-workflow-engine-deps'
import type { AutomationRunTargetResult } from './run-target-resolution'

export type AutomationWorkflowTargetedStepLauncher = (
  request: AutomationWorkflowStepLaunchRequest & { target: AutomationRunTargetResult }
) => Promise<{ chatSessionId: string; workspaceId: string }>

type AutomationServiceOptions = NonNullable<ConstructorParameters<typeof AutomationService>[1]>

/** The automation service with multi-step workflow runs: step results pass through the workflow engine first. */
export class WorkflowAutomationService extends AutomationService {
  readonly workflow: AutomationWorkflowEngine

  constructor(
    store: Store,
    opts: AutomationServiceOptions & {
      workflowStepLauncher?: AutomationWorkflowTargetedStepLauncher
    } = {}
  ) {
    super(store, opts)
    const { workflowStepLauncher, terminalObserver } = opts
    const readAutomation = (id: string) =>
      this.store.listAutomations().find((automation) => automation.id === id) ?? null
    this.workflow = new AutomationWorkflowEngine({
      findRun: (runId) => this.store.listAutomationRuns().find((run) => run.id === runId) ?? null,
      readAutomation,
      writeRun: (result) => this.runs.updateRun(result),
      settleRun: (result) => super.markDispatchResult(result),
      launchStep: workflowStepLauncher
        ? (request) =>
            workflowStepLauncher({ ...request, target: this.resolveTarget(request.automation) })
        : null,
      inLane: (automationId, operation) => this.runInAutomationLane(automationId, operation),
      notifyWaiting: (run) =>
        terminalObserver?.onRunWaitingForInput?.(run, readAutomation(run.automationId))
    })
    // Paused runs, approvals and later-step launches belong to the engine, not the watcher.
    this.runsToReattach = () =>
      this.store.listAutomationRuns().filter((run) => !this.workflow.ownsRun(run))
  }

  override start(): void {
    this.workflow.start(this.store.listAutomationRuns())
    super.start()
  }

  override stop(): void {
    super.stop()
    this.workflow.dispose()
  }

  override async markDispatchResult(result: AutomationDispatchResult): Promise<AutomationRun> {
    return (await this.workflow.intercept(result)) ?? (await super.markDispatchResult(result))
  }
}
