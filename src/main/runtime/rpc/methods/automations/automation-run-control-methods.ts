import { AutomationRunApprove } from '../../../../../shared/rpc-contract/automations/automation-run-control-params'
import { AutomationRunRef } from '../../../../../shared/rpc-contract/automations/automation-params'
import { defineMethod } from '../../core'

/** Workflow run controls: resume a paused run, stop it, or answer its approval step. */
export const AUTOMATION_RUN_CONTROL_METHODS = [
  defineMethod({
    name: 'automation.runResume',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AutomationRunRef,
    handler: async (params, { runtime }) => ({
      run: await runtime.parts.commands.automations.resumeAutomationRun(
        params.automationId,
        params.runId,
        params.expectedOwner
      )
    })
  }),
  defineMethod({
    name: 'automation.runCancel',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AutomationRunRef,
    handler: async (params, { runtime }) => ({
      run: await runtime.parts.commands.automations.stopAutomationRun(
        params.automationId,
        params.runId,
        params.expectedOwner
      )
    })
  }),
  defineMethod({
    name: 'automation.runApprove',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: AutomationRunApprove,
    handler: async (params, { runtime }) => ({
      run: await runtime.parts.commands.automations.approveAutomationRun(
        params.automationId,
        params.runId,
        params.choice,
        params.expectedOwner
      )
    })
  })
]
