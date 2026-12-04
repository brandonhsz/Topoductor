import type { TopoRuntimeService } from '../runtime/topo-runtime'
import { automationStepLaunchView } from '../../shared/automations/workflow/automation-step-launch-view'
import { launchAutomationChatAgent } from './automation-chat-agent-launch'
import { readAutomationRunReceipt } from './automation-run-receipt'
import type { AutomationWorkflowStepLaunchRequest } from './automation-workflow-engine-deps'
import type { AutomationRunTargetResult } from './run-target-resolution'

/** Sends one workflow step through the ordinary Chat launch, keyed by the step's own operation identity. */
export async function launchAutomationWorkflowStep(
  runtime: TopoRuntimeService,
  request: AutomationWorkflowStepLaunchRequest & { target: AutomationRunTargetResult }
): Promise<{ chatSessionId: string; workspaceId: string }> {
  const { automation, run, step, prompt, identity, previousSessionId, target } = request
  if (!target.ok) {
    throw new Error(target.error)
  }
  if (!run.workspaceId) {
    throw new Error('This run has no workspace to continue in.')
  }
  // A restart replays the same identity; an accepted prompt is observed, never sent again.
  const receipt = readAutomationRunReceipt(await runtime.openAgentSessionRecordStore(), identity)
  if (receipt?.kind === 'chat' && receipt.accepted) {
    return { chatSessionId: receipt.sessionId, workspaceId: receipt.workspaceId }
  }
  const launched = await launchAutomationChatAgent(runtime, {
    automation: automationStepLaunchView(automation, step, {
      prompt,
      workspaceId: run.workspaceId,
      continueSession: previousSessionId !== null
    }),
    run: {
      id: identity.id,
      title: run.title,
      scheduledFor: run.scheduledFor,
      createdAt: identity.createdAt
    },
    target,
    // Chat reuse sends into the newest earlier run's session; this names the step's predecessor.
    runs: previousSessionId
      ? [
          {
            ...run,
            id: `${identity.id}:previous`,
            sessionKind: 'chat',
            chatSessionId: previousSessionId
          }
        ]
      : []
  })
  if (!launched.chatSessionId) {
    throw new Error('The step did not start a chat.')
  }
  return { chatSessionId: launched.chatSessionId, workspaceId: launched.workspaceId }
}
