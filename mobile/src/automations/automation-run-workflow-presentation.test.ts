import { describe, expect, it } from 'vitest'
import { runsPageSchema } from './automation-reply-schema'
import { automationRunStatusLabel, runMatchesOutcome } from './automation-run-presentation'
import {
  automationRunStepRows,
  automationRunWorkflowControls
} from './automation-run-workflow-presentation'
import { savedRun } from './automation-run-fixture'
import { translate, type Translate } from '../i18n/mobile-i18n'

const t: Translate = (_key, fallback) => fallback

const workflow = {
  steps: [
    { id: 'plan', kind: 'agent', title: 'Plan', prompt: 'plan it' },
    { id: 'gate', kind: 'approval', title: 'Ship?', detail: 'Check the plan' },
    { id: 'ship', kind: 'agent', prompt: '{{previous.output}}' }
  ],
  records: [
    { id: 'plan', status: 'completed', attempt: 0, corrections: 0, output: 'the plan' },
    { id: 'gate', status: 'waiting', attempt: 0, corrections: 0 },
    { id: 'ship', status: 'pending', attempt: 0, corrections: 0 }
  ]
}

describe('workflow runs on mobile', () => {
  it('lists steps and offers the waiting approval choices', () => {
    const [run] = runsPageSchema.parse({
      runs: [
        {
          ...savedRun('flow'),
          status: 'waiting_for_input',
          waitingForInput: { kind: 'workflow_approval', since: 1, detail: 'Ship?' },
          workflow
        }
      ]
    }).runs
    const rows = automationRunStepRows(run, translate)!
    expect(rows.map((row) => [row.label, row.statusLabel])).toEqual([
      ['Plan', 'Done'],
      ['Ship?', 'Waiting for you'],
      ['Step 3', 'Not started']
    ])
    expect(rows[0].detail).toBe('the plan')
    expect(rows[1].choices).toEqual(['Approve', 'Reject'])
    expect(rows[2].choices).toBeNull()
    expect(automationRunWorkflowControls(run)).toEqual({ resume: false, cancel: true })
  })

  it('reads paused runs as active and resumable', () => {
    const [run] = runsPageSchema.parse({
      runs: [{ ...savedRun('paused'), status: 'paused', error: 'boom', workflow }]
    }).runs
    expect(automationRunStatusLabel(run.status, t)).toBe('Paused')
    expect(runMatchesOutcome(run, 'active')).toBe(true)
    expect(automationRunWorkflowControls(run).resume).toBe(true)
  })

  it('keeps single-prompt and unreadable journals as plain runs', () => {
    const runs = runsPageSchema.parse({
      runs: [savedRun('plain'), { ...savedRun('odd'), workflow: { steps: 'x' } }]
    }).runs
    expect(runs.map((run) => automationRunStepRows(run, translate))).toEqual([null, null])
  })
})
