import { describe, expect, it } from 'vitest'
import type { AutomationRun } from '../shared/automations/history/automation-run'
import { formatAutomationRun, formatAutomationRuns } from './automation-format'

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
})
