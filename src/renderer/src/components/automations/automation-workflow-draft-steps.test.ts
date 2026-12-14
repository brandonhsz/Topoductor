import { describe, expect, it } from 'vitest'
import {
  addAutomationDraftStep,
  automationDraftStepsForSave,
  moveAutomationDraftStep,
  parseAutomationChoiceList,
  removeAutomationDraftStep
} from './automation-workflow-draft-steps'

describe('automation workflow draft steps', () => {
  it('turns the main prompt into step 1 when the first follow-up is added', () => {
    const steps = addAutomationDraftStep(undefined, 'approval', 'audit')
    expect(steps).toEqual([
      { id: 'step-1', kind: 'agent', prompt: 'audit' },
      { id: 'step-2', kind: 'approval', title: 'Continue?' }
    ])
    expect(addAutomationDraftStep(steps, 'agent', 'audit')[2]).toMatchObject({
      id: 'step-3',
      kind: 'agent',
      prompt: '{{previous.output}}'
    })
  })

  it('keeps step 1 in place and drops back to a plain automation', () => {
    const steps = addAutomationDraftStep(
      addAutomationDraftStep(undefined, 'agent', 'a'),
      'approval',
      'a'
    )
    expect(moveAutomationDraftStep(steps, 1, -1).map((step) => step.id)).toEqual([
      'step-1',
      'step-2',
      'step-3'
    ])
    expect(moveAutomationDraftStep(steps, 1, 1).map((step) => step.id)).toEqual([
      'step-1',
      'step-3',
      'step-2'
    ])
    expect(removeAutomationDraftStep(steps, 0)).toHaveLength(3)
    expect(removeAutomationDraftStep(removeAutomationDraftStep(steps, 2), 1)).toEqual([])
  })

  it('saves validated steps with the current main prompt', () => {
    const steps = addAutomationDraftStep(undefined, 'agent', 'old')
    expect(automationDraftStepsForSave(steps, 'new', 'claude')[0]).toMatchObject({ prompt: 'new' })
    expect(automationDraftStepsForSave(steps.slice(0, 1), 'new', 'claude')).toEqual([])
    expect(() =>
      automationDraftStepsForSave(
        [steps[0]!, { id: 'b', kind: 'agent', prompt: '{{steps.zzz.output}}' }],
        'x',
        'claude'
      )
    ).toThrow('earlier step')
  })

  it('reads comma-separated choices', () => {
    expect(parseAutomationChoiceList(' Ship, Hold ,, ')).toEqual(['Ship', 'Hold'])
    expect(parseAutomationChoiceList('  ')).toBeUndefined()
  })
})
