import '../../../../../shared/protocol-version'
import {
  AUTOMATION_OWNER_FENCING_RUNTIME_CAPABILITY,
  AUTOMATION_WORKFLOW_RUNTIME_CAPABILITY
} from '../../../../../shared/automations/automation-runtime-capabilities'
import type {
  AutomationRun,
  AutomationRunsPage
} from '../../../../../shared/automations/history/automation-run'
import { projectAutomationRunForLegacyClient } from '../../../../../shared/automations/workflow/automation-run-legacy-projection'
import {
  AutomationRunApprove,
  AutomationRunRef
} from '../../../../../shared/rpc-contract/automation-run-control-params'
import type { AutomationOwnerPrecondition } from '../../../../../shared/automations/ownership/automation-owner-precondition'
import { remoteRpcContentBudget } from '../../../../../shared/remote-rpc-content-budget'
import { defineMethod, type RpcContext } from '../../core'
import { previewAutomationRunsPage } from './automation-runs-preview-page'
import {
  AutomationCreate,
  AutomationId,
  AutomationList,
  AutomationRuns,
  AutomationUpdate
} from '../../../../../shared/rpc-contract/automation-params'

function mutationOwner(
  id: string,
  expectedOwner: AutomationOwnerPrecondition | undefined,
  context: RpcContext
): AutomationOwnerPrecondition | undefined {
  if (
    expectedOwner ||
    context.clientCapabilities === undefined ||
    context.clientCapabilities.includes(AUTOMATION_OWNER_FENCING_RUNTIME_CAPABILITY)
  ) {
    return expectedOwner
  }
  // Legacy clients cannot echo owner metadata, so snapshot it at the RPC boundary.
  return context.runtime.automationOwnerPrecondition(id) ?? undefined
}

function legacyClient(context: RpcContext): boolean {
  return (
    context.clientCapabilities !== undefined &&
    !context.clientCapabilities.includes(AUTOMATION_WORKFLOW_RUNTIME_CAPABILITY)
  )
}

function clientRun(run: AutomationRun, context: RpcContext): AutomationRun {
  return legacyClient(context) ? projectAutomationRunForLegacyClient(run) : run
}

function clientRunsPage<T extends Pick<AutomationRunsPage, 'runs'>>(
  page: T,
  context: RpcContext
): T {
  return legacyClient(context)
    ? { ...page, runs: page.runs.map(projectAutomationRunForLegacyClient) }
    : page
}

export const AUTOMATION_METHODS = [
  defineMethod({
    name: 'automation.list',
    permission: 'workspace',
    params: AutomationList,
    // The projection retains `automations`, so old clients ignore the added owner metadata.
    handler: (params, { runtime }) => runtime.listAutomationsForScope(params)
  }),
  defineMethod({
    name: 'automation.show',
    permission: 'workspace',
    params: AutomationId,
    // Return optional owner metadata for CLI mutations; older hosts omit it and older clients ignore it.
    handler: (params, { runtime }) => {
      const automation = runtime.showAutomation(params.id, params.expectedOwner)
      const owner = runtime.automationOwnerPrecondition(params.id)
      return owner ? { automation, owner } : { automation }
    }
  }),
  defineMethod({
    name: 'automation.create',
    permission: 'workspace',
    params: AutomationCreate,
    handler: async (params, { runtime }) => ({
      automation: await runtime.createAutomation(params)
    })
  }),
  defineMethod({
    name: 'automation.update',
    permission: 'workspace',
    params: AutomationUpdate,
    handler: async (params, context) => ({
      automation: await context.runtime.updateAutomation(params.id, params.updates, {
        expectedOwner: mutationOwner(params.id, params.expectedOwner, context),
        destination: params.destination,
        expectedWorkspaceMode: params.expectedWorkspaceMode
      })
    })
  }),
  defineMethod({
    name: 'automation.delete',
    permission: 'workspace',
    params: AutomationId,
    handler: (params, context) =>
      context.runtime.deleteAutomation(
        params.id,
        mutationOwner(params.id, params.expectedOwner, context)
      )
  }),
  defineMethod({
    name: 'automation.runNow',
    permission: 'workspace',
    params: AutomationId,
    handler: async (params, context) => ({
      run: clientRun(
        await context.runtime.runAutomationNow(
          params.id,
          mutationOwner(params.id, params.expectedOwner, context)
        ),
        context
      )
    })
  }),
  defineMethod({
    name: 'automation.runResume',
    permission: 'workspace',
    params: AutomationRunRef,
    handler: async (params, { runtime }) => ({
      run: await runtime.resumeAutomationRun(
        params.automationId,
        params.runId,
        params.expectedOwner
      )
    })
  }),
  defineMethod({
    name: 'automation.runCancel',
    permission: 'workspace',
    params: AutomationRunRef,
    handler: async (params, { runtime }) => ({
      run: await runtime.cancelAutomationRun(
        params.automationId,
        params.runId,
        params.expectedOwner
      )
    })
  }),
  defineMethod({
    name: 'automation.runApprove',
    permission: 'workspace',
    params: AutomationRunApprove,
    handler: async (params, { runtime }) => ({
      run: await runtime.approveAutomationRun(
        params.automationId,
        params.runId,
        params.choice,
        params.expectedOwner
      )
    })
  }),
  defineMethod({
    name: 'automation.runs',
    permission: 'workspace',
    params: AutomationRuns,
    handler: (params, context) => {
      const { runtime, requestId } = context
      if (params.runId !== undefined) {
        if (!params.automationId) {
          throw new Error('A run id requires an automation id.')
        }
        return {
          run: clientRun(
            runtime.showAutomationRun(params.automationId, params.runId, params.expectedOwner),
            context
          )
        }
      }
      if (params.preview) {
        return previewAutomationRunsPage(
          clientRunsPage(
            runtime.listAutomationRunsPage(
              params.automationId,
              params.expectedOwner,
              params.limit,
              params.cursor
            ),
            context
          ),
          remoteRpcContentBudget(requestId ?? '')
        )
      }
      if (params.limit !== undefined || params.cursor !== undefined) {
        return clientRunsPage(
          runtime.listAutomationRunsPage(
            params.automationId,
            params.expectedOwner,
            params.limit,
            params.cursor
          ),
          context
        )
      }
      return clientRunsPage(
        { runs: runtime.listAutomationRuns(params.automationId, params.expectedOwner) },
        context
      )
    }
  })
]
