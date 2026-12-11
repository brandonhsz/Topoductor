import { describe, expect, it } from 'vitest'
import { runsPageSchema } from './automation-reply-schema'
import {
  automationRunErrorText,
  automationRunStatusLabel,
  automationRunWaitText,
  runMatchesOutcome
} from './automation-run-presentation'
import { savedRun } from './automation-run-fixture'
import type { Translate } from '../i18n/mobile-i18n'

const t: Translate = (_key, fallback) => fallback

describe('automation runs waiting for input on mobile', () => {
  it('reads a waiting run, lists it as active, and says what it waits on', () => {
    const [run] = runsPageSchema.parse({
      runs: [
        {
          ...savedRun('waiting'),
          status: 'waiting_for_input',
          sessionKind: 'chat',
          chatSessionId: 'session-1',
          waitingForInput: { kind: 'question', since: 1, detail: 'Which branch?' }
        }
      ]
    }).runs
    expect(automationRunStatusLabel(run.status, t)).toBe('Needs your input')
    expect(runMatchesOutcome(run, 'active')).toBe(true)
    expect(automationRunWaitText(run, t)).toContain('Which branch?')
  })

  it('keeps runs whose status or wait this build cannot read', () => {
    const runs = runsPageSchema.parse({
      runs: [
        { ...savedRun('future'), status: 'some_future_status' },
        { ...savedRun('odd-wait'), status: 'waiting_for_input', waitingForInput: { kind: 1 } }
      ]
    }).runs
    expect(runs.map((run) => run.id)).toEqual(['future', 'odd-wait'])
    expect(automationRunStatusLabel('some_future_status', t)).toBe('Unknown result')
    expect(runs[1].waitingForInput).toBeNull()
    expect(automationRunWaitText(runs[1], t)).toBe('The agent is waiting for your input.')
  })
})

// Echoes the key and params, so a test sees which copy was chosen.
const keyT: Translate = (key, _fallback, options) => `${key} ${JSON.stringify(options ?? {})}`
const STORED = 'stored English from the host'

describe('automationRunErrorText', () => {
  it("shows the offline bridge copy with the run's distro", () => {
    expect(
      automationRunErrorText(
        { error: STORED, errorCode: 'wslBridgeOffline', errorParams: { distro: 'Ubuntu' } },
        keyT
      )
    ).toBe('automations.runFailures.wslBridgeOffline {"distro":"Ubuntu"}')
  })

  it('keeps the stored English when the distro param is unusable', () => {
    expect(
      automationRunErrorText(
        { error: STORED, errorCode: 'wslBridgeOffline', errorParams: {} },
        keyT
      )
    ).toBe(STORED)
  })

  it('keeps the stored English for a code this app does not know (a newer host)', () => {
    expect(
      automationRunErrorText(
        { error: STORED, errorCode: 'someFutureCode', errorParams: { distro: 'Ubuntu' } },
        keyT
      )
    ).toBe(STORED)
  })
})
