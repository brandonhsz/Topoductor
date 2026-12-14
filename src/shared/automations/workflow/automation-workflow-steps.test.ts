import { describe, expect, it } from 'vitest'
import { parseAutomationSteps } from './automation-workflow-steps'
import { renderAutomationStepTemplate } from './automation-step-template'
import { checkAutomationReturns, automationReturnsSchemaProblem } from './automation-step-returns'
import {
  automationRunStepOperationIdentity,
  createAutomationRunWorkflow
} from './automation-run-workflow'
import { projectAutomationRunForLegacyClient } from './automation-run-legacy-projection'
import type { AutomationRun } from '../history/automation-run'

describe('parseAutomationSteps', () => {
  it('normalizes agent and approval steps', () => {
    expect(
      parseAutomationSteps(
        [
          { id: 'a', kind: 'agent', prompt: 'go', title: '  Plan ', continueSession: false },
          {
            id: 'gate',
            kind: 'approval',
            title: ' Ok? ',
            choices: ['Yes', 'No'],
            stopChoices: ['no']
          },
          { id: 'b', kind: 'agent', prompt: '{{steps.a.output}}', continueSession: true }
        ],
        'claude'
      )
    ).toEqual([
      { id: 'a', kind: 'agent', title: 'Plan', prompt: 'go' },
      { id: 'gate', kind: 'approval', title: 'Ok?', choices: ['Yes', 'No'], stopChoices: ['no'] },
      { id: 'b', kind: 'agent', prompt: '{{steps.a.output}}', continueSession: true }
    ])
  })

  it.each([
    [[{ id: 'g', kind: 'approval', title: 'x' }], 'first workflow step must be an agent'],
    [[{ id: 'a', kind: 'agent', prompt: '{{previous.output}}' }], 'no earlier step'],
    [
      [
        { id: 'a', kind: 'agent', prompt: 'x' },
        { id: 'b', kind: 'agent', prompt: '{{steps.c.output}}' }
      ],
      'must name an earlier step'
    ],
    [
      [
        { id: 'a', kind: 'agent', prompt: 'x' },
        { id: 'a', kind: 'agent', prompt: 'y' }
      ],
      'used twice'
    ],
    [
      [
        { id: 'a', kind: 'agent', prompt: 'x' },
        { id: 'b', kind: 'agent', prompt: 'y', agentId: 'codex', continueSession: true }
      ],
      'different agent'
    ],
    [
      [{ id: 'a', kind: 'agent', prompt: 'x', returns: { type: 'object', oneOf: [] } }],
      'unsupported keyword'
    ],
    [
      [
        { id: 'a', kind: 'agent', prompt: 'x' },
        { id: 'g', kind: 'approval', title: 't', stopChoices: ['Maybe'] }
      ],
      'among the step'
    ]
  ])('rejects invalid definitions (%#)', (steps, message) => {
    expect(() => parseAutomationSteps(steps, 'claude')).toThrow(message)
  })
})

describe('renderAutomationStepTemplate', () => {
  it('substitutes text and structured paths, leaving unknown values empty', () => {
    expect(
      renderAutomationStepTemplate(
        '{{ previous.output }}|{{steps.t.output.items}}|{{steps.t.output.missing}}|{{steps.x.output}}',
        {
          previous: { output: 'last' },
          steps: { t: { output: '{}', structured: { items: [1, 2] } } }
        }
      )
    ).toBe('last|[1,2]||')
  })
})

describe('checkAutomationReturns', () => {
  const schema = {
    type: 'object' as const,
    required: ['ok', 'count'],
    properties: { ok: { type: 'boolean' as const }, count: { type: 'integer' as const } }
  }

  it('reads the last fenced json block', () => {
    expect(
      checkAutomationReturns(
        'draft ```json\n{"ok":false}\n``` final ```json\n{"ok":true,"count":2}\n```',
        schema
      )
    ).toEqual({ ok: true, value: { ok: true, count: 2 } })
  })

  it('reports schema violations', () => {
    expect(checkAutomationReturns('{"ok":"yes"}', schema)).toEqual({
      ok: false,
      errors: ['$.count is required', '$.ok must be a boolean']
    })
    expect(checkAutomationReturns('no json here', schema)).toMatchObject({ ok: false })
  })

  it('accepts well-formed schemas only', () => {
    expect(automationReturnsSchemaProblem(schema)).toBeNull()
    expect(automationReturnsSchemaProblem({ type: 'map' })).toContain('unknown type')
  })
})

describe('step operation identity', () => {
  it('keeps the run identity for the first prompt and varies it per step, attempt and correction', () => {
    const workflow = createAutomationRunWorkflow([
      { id: 'a', kind: 'agent', prompt: 'x' },
      { id: 'b', kind: 'agent', prompt: 'y' }
    ])
    const run = { id: 'r', createdAt: 5, workflow }
    expect(automationRunStepOperationIdentity(run)).toEqual({ id: 'r', createdAt: 5 })
    workflow.records[0]!.status = 'completed'
    expect(automationRunStepOperationIdentity(run).id).toBe('r:b:0:0')
    workflow.records[1]!.corrections = 1
    expect(automationRunStepOperationIdentity(run).id).toBe('r:b:0:1')
  })
})

describe('projectAutomationRunForLegacyClient', () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: projection reads status, error and workflow.
  const base = {
    id: 'r',
    status: 'paused',
    error: 'boom',
    workflow: { steps: [], records: [] }
  } as unknown as AutomationRun

  it('shows paused and cancelled runs as failed runs without the journal', () => {
    const paused = projectAutomationRunForLegacyClient(base)
    expect(paused.status).toBe('dispatch_failed')
    expect(paused.error).toContain('Workflow paused: boom')
    expect(paused.workflow).toBeUndefined()
    expect(projectAutomationRunForLegacyClient({ ...base, status: 'cancelled' }).status).toBe(
      'dispatch_failed'
    )
  })

  it('leaves ordinary runs untouched', () => {
    const plain = { ...base, status: 'completed' as const, workflow: undefined }
    expect(projectAutomationRunForLegacyClient(plain)).toBe(plain)
  })
})
