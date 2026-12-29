import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AutomationRun,
  AutomationRunInputRequest
} from '../../../shared/automations/history/automation-run'
import {
  createRuntimeAutomationRunTerminalObserver,
  type AutomationRunTerminalHost
} from './runtime-terminal-run-observer'

type TerminalWait = AutomationRunTerminalHost['parts']['input']['waitForTerminal']

const BUSY = { satisfied: false }

function observerFor(waitForTerminal: TerminalWait) {
  return createRuntimeAutomationRunTerminalObserver({
    parts: {
      records: { getTerminalHandleForPaneKey: () => 'handle-1' },
      input: { waitForTerminal },
      queries: { readTerminal: async () => ({ tail: ['screen'] }) },
      window: { canOpenRunTerminals: () => true }
    }
  })
}

function waitingRun(since: number): AutomationRun {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the observer reads only status and waitingForInput.
  return {
    status: 'waiting_for_input',
    waitingForInput: { kind: 'approval', since, detail: null }
  } as AutomationRun
}

describe('terminal automation runs waiting for input', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('waits while the agent is blocked on the user, then completes once answered', async () => {
    const waitForTerminal = vi
      .fn<TerminalWait>()
      .mockResolvedValueOnce(BUSY)
      .mockResolvedValueOnce({ satisfied: false, blockedReason: 'agent-approval-prompt' })
      .mockResolvedValueOnce({ satisfied: false, blockedReason: 'agent-approval-prompt' })
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ satisfied: true })
    const reports: (AutomationRunInputRequest | null)[] = []
    const observed = observerFor(waitForTerminal).observeCompletion('handle-1', {
      signal: new AbortController().signal,
      onWaitingForInput: (request) => reports.push(request),
      inputWaitTimeoutMs: 60_000
    })
    await vi.advanceTimersByTimeAsync(10_000)

    await expect(observed).resolves.toMatchObject({ status: 'completed' })
    expect(reports).toEqual([{ kind: 'approval', since: expect.any(Number), detail: null }, null])
  })

  it('fails with a clear error once the wait outlasts the timeout', async () => {
    const waitForTerminal = vi
      .fn<TerminalWait>()
      .mockResolvedValueOnce(BUSY)
      .mockResolvedValue({ satisfied: false, blockedReason: 'agent-interactive-prompt' })
    const reports: (AutomationRunInputRequest | null)[] = []
    const observed = observerFor(waitForTerminal).observeCompletion('handle-1', {
      signal: new AbortController().signal,
      onWaitingForInput: (request) => reports.push(request),
      inputWaitTimeoutMs: 5_000
    })
    await vi.advanceTimersByTimeAsync(10_000)

    await expect(observed).resolves.toMatchObject({
      status: 'dispatch_failed',
      errorCode: 'inputWaitTimedOut'
    })
    expect(reports).toEqual([{ kind: 'question', since: expect.any(Number), detail: null }])
  })

  it('keeps the hooks-review guidance when a hooks review is never answered', async () => {
    const waitForTerminal = vi
      .fn<TerminalWait>()
      .mockResolvedValueOnce(BUSY)
      .mockResolvedValue({ satisfied: false, blockedReason: 'agent-hooks-review-prompt' })
    const observed = observerFor(waitForTerminal).observeCompletion('handle-1', {
      signal: new AbortController().signal,
      inputWaitTimeoutMs: 5_000
    })
    await vi.advanceTimersByTimeAsync(10_000)

    await expect(observed).resolves.toMatchObject({
      status: 'dispatch_failed',
      errorCode: 'hooksReviewBlocked'
    })
  })

  it('ends a restored wait the user answered while Topo was down', async () => {
    const waitForTerminal = vi
      .fn<TerminalWait>()
      .mockResolvedValueOnce(BUSY)
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ satisfied: true })
    const reports: (AutomationRunInputRequest | null)[] = []
    const observed = observerFor(waitForTerminal).observeCompletion('handle-1', {
      signal: new AbortController().signal,
      run: waitingRun(Date.now() - 60_000),
      onWaitingForInput: (request) => reports.push(request)
    })
    await vi.advanceTimersByTimeAsync(5_000)

    await expect(observed).resolves.toMatchObject({ status: 'completed' })
    expect(reports).toEqual([null])
  })

  it('counts a restored wait from when it began before the restart', async () => {
    const since = Date.now() - 9_000
    const waitForTerminal = vi
      .fn<TerminalWait>()
      .mockResolvedValueOnce(BUSY)
      .mockResolvedValue({ satisfied: false, blockedReason: 'agent-approval-prompt' })
    const reports: (AutomationRunInputRequest | null)[] = []
    const observed = observerFor(waitForTerminal).observeCompletion('handle-1', {
      signal: new AbortController().signal,
      run: waitingRun(since),
      onWaitingForInput: (request) => reports.push(request),
      inputWaitTimeoutMs: 10_000
    })
    await vi.advanceTimersByTimeAsync(3_000)

    await expect(observed).resolves.toMatchObject({ errorCode: 'inputWaitTimedOut' })
    expect(reports).toEqual([{ kind: 'approval', since, detail: null }])
  })
})
