import {
  automationStepTemplateContext,
  previousAgentStepSession,
  type AutomationRunWorkflow
} from './automation-run-workflow'
import {
  automationReturnsCorrectionPrompt,
  automationReturnsInstruction
} from './automation-step-returns'
import { renderAutomationStepTemplate } from './automation-step-template'

/** The prompt an agent step sends now, and the chat it goes into (null starts a fresh one). */
export function automationStepLaunchPrompt(
  workflow: AutomationRunWorkflow,
  index: number,
  runChatSessionId: string | null
): { prompt: string; previousSessionId: string | null } {
  const step = workflow.steps[index]
  const record = workflow.records[index]
  if (step?.kind !== 'agent' || !record) {
    throw new Error('Not an agent step.')
  }
  if (record.corrections > 0 && step.returns) {
    return {
      prompt: automationReturnsCorrectionPrompt([record.error ?? 'invalid result'], step.returns),
      previousSessionId: record.chatSessionId ?? runChatSessionId
    }
  }
  return {
    prompt:
      renderAutomationStepTemplate(step.prompt, automationStepTemplateContext(workflow, index)) +
      (step.returns ? automationReturnsInstruction(step.returns) : ''),
    previousSessionId: step.continueSession ? previousAgentStepSession(workflow, index) : null
  }
}
