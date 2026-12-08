import { describe, expect, it } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import { applyAutomationWorkflowSteps } from './automation-workflow-definition'

function automation(surface: Automation['surface']): Automation {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only agent and surface are read.
  return { agentId: 'claude', surface } as Automation
}

describe('applyAutomationWorkflowSteps', () => {
  it('stores normalized steps on chat automations', () => {
    const chat = automation('chat')
    applyAutomationWorkflowSteps(chat, [{ id: 'a', kind: 'agent', prompt: 'go', extra: 1 }])
    expect(chat.steps).toEqual([{ id: 'a', kind: 'agent', prompt: 'go' }])
  })

  it('refuses steps on the terminal surface', () => {
    expect(() =>
      applyAutomationWorkflowSteps(automation(undefined), [
        { id: 'a', kind: 'agent', prompt: 'go' }
      ])
    ).toThrow('Workflow steps run in Chat')
  })

  it('clears the workflow with an empty list and leaves omitted steps alone', () => {
    const chat = {
      ...automation('chat'),
      steps: [{ id: 'a', kind: 'agent' as const, prompt: 'x' }]
    }
    applyAutomationWorkflowSteps(chat, undefined)
    expect(chat.steps).toHaveLength(1)
    applyAutomationWorkflowSteps(chat, [])
    expect(chat.steps).toBeUndefined()
  })

  it('keeps step 1 and the automation prompt as one prompt', () => {
    const chat = { ...automation('chat'), prompt: 'old' }
    applyAutomationWorkflowSteps(chat, [{ id: 'a', kind: 'agent', prompt: 'from steps' }])
    expect(chat.prompt).toBe('from steps')
    chat.prompt = 'edited by an older client'
    applyAutomationWorkflowSteps(chat, chat.steps, false)
    expect(chat.steps?.[0]).toMatchObject({ prompt: 'edited by an older client' })
  })
})
