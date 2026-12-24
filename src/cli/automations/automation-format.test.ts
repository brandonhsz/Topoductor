import { describe, expect, it } from 'vitest'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { formatAutomationRun } from './automation-format'
import { formatAutomationRuns } from './automation-runs-format'

function run(overrides: Partial<AutomationRun>): AutomationRun {
  return {
    id: 'run-1',
    automationId: 'automation-1',
    title: 'Nightly check',
    scheduledFor: Date.UTC(2026, 10, 25, 9),
    status: 'dispatched',
    trigger: 'scheduled',
    workspaceId: null,
    sessionKind: 'chat',
    chatSessionId: 'session-1',
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: null,
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: null,
    dispatchedAt: null,
    createdAt: 1,
    ...overrides
  }
}

describe('automation run formatting', () => {
  it('shows what a waiting run is blocked on and where to answer it', () => {
    const waiting = run({
      status: 'waiting_for_input',
      waitingForInput: { kind: 'approval', since: Date.UTC(2026, 10, 25, 9, 5), detail: 'rm -rf' }
    })
    expect(formatAutomationRuns({ runs: [waiting] })).toContain(
      'waiting: an approval since 2026-11-25T09:05:00.000Z: rm -rf (open the session in Topo to answer)'
    )
    expect(formatAutomationRun({ run: waiting })).toContain(
      'Run run-1 is waiting for your input (waiting_for_input).'
    )
  })

  it('omits the wait line once the run moved on', () => {
    expect(formatAutomationRuns({ runs: [run({})] })).not.toContain('waiting:')
  })

  it('shows per-step progress and the approve command for a workflow run', () => {
    const waiting = run({
      status: 'waiting_for_input',
      waitingForInput: { kind: 'workflow_approval', since: 0, detail: 'Ship it?' },
      workflow: {
        steps: [
          { id: 'plan', kind: 'agent', prompt: 'Plan' },
          { id: 'gate', kind: 'approval', title: 'Ship it?' }
        ],
        records: [
          {
            id: 'plan',
            status: 'completed',
            attempt: 0,
            corrections: 0,
            startedAt: 1,
            completedAt: 2,
            chatSessionId: 'c',
            output: 'A plan',
            error: null
          },
          {
            id: 'gate',
            status: 'waiting',
            attempt: 0,
            corrections: 0,
            startedAt: 2,
            completedAt: null,
            chatSessionId: null,
            output: null,
            error: null
          }
        ]
      }
    })
    const text = formatAutomationRuns({ runs: [waiting] })
    expect(text).toContain('1. Step 1 [agent] completed: A plan')
    expect(text).toContain('2. Ship it? [approval] waiting')
    expect(text).toContain('next: topo automations approve run-1 --choice <Approve|Reject>')
    expect(text).toContain('answer with topo automations approve or in Topo')
  })

  it('points a paused run at resume and cancel', () => {
    const paused = run({
      status: 'paused',
      error: 'boom',
      workflow: {
        steps: [{ id: 'plan', kind: 'agent', prompt: 'Plan' }],
        records: [
          {
            id: 'plan',
            status: 'failed',
            attempt: 1,
            corrections: 0,
            startedAt: 1,
            completedAt: 2,
            chatSessionId: null,
            output: null,
            error: 'boom'
          }
        ]
      }
    })
    expect(formatAutomationRun({ run: paused })).toContain('paused at a failed step')
    expect(formatAutomationRuns({ runs: [paused] })).toContain(
      '1. Step 1 [agent] failed (attempt 2): boom'
    )
    expect(formatAutomationRuns({ runs: [paused] })).toContain(
      'next: topo automations resume run-1'
    )
  })
})
