import { AUTOMATION_WORKFLOW_RUNTIME_CAPABILITY } from '../../../../../shared/automations/automation-runtime-capabilities'
import type {
  AutomationRun,
  AutomationRunsPage
} from '../../../../../shared/automations/history/automation-run'
import { projectAutomationRunForLegacyClient } from '../../../../../shared/automations/workflow/automation-run-legacy-projection'
import type { RpcContext } from '../../core'

/** Clients without workflow support see a run as a single-prompt run. */
function legacyClient(context: RpcContext): boolean {
  return (
    context.clientCapabilities !== undefined &&
    !context.clientCapabilities.includes(AUTOMATION_WORKFLOW_RUNTIME_CAPABILITY)
  )
}

export function clientRun(run: AutomationRun, context: RpcContext): AutomationRun {
  return legacyClient(context) ? projectAutomationRunForLegacyClient(run) : run
}

export function clientRunsPage<T extends Pick<AutomationRunsPage, 'runs'>>(
  page: T,
  context: RpcContext
): T {
  return legacyClient(context)
    ? { ...page, runs: page.runs.map(projectAutomationRunForLegacyClient) }
    : page
}
