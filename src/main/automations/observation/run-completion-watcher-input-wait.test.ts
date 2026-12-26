import { closeTestStores, createStore, testState } from '../../persistence/persistence-test-harness'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { AutomationService } from '../automation-service'
import type {
  AutomationRunCompletionObservation,
  AutomationRunObservationOptions,
  AutomationRunTerminalObserver
} from './run-completion-watcher'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  ipcMain: { handle: () => {} },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

type TestStore = Awaited<ReturnType<typeof createStore>>

const LAUNCH_TARGET = {
  workspaceId: 'wt1',
  terminalSessionId: 'tab-1',
  terminalPaneKey: 'tab-1:11111111-2222-4333-8444-555555555555',
  terminalPtyId: 'pty-1'
}

function createAutomation(store: TestStore, inputWaitTimeoutMinutes?: number): Automation {
  store.addRepo({ id: 'r1', path: '/repo', displayName: 'test', badgeColor: '#fff', addedAt: 1 })
  return store.createAutomation({
    name: 'Nightly check',
    prompt: 'Check the repo',
    agentId: 'claude',
    projectId: 'r1',
    workspaceMode: 'existing',
    workspaceId: 'r1::/repo',
    timezone: 'UTC',
    rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
    dtstart: new Date('2026-05-12T00:00:00Z').getTime(),
    ...(inputWaitTimeoutMinutes ? { inputWaitTimeoutMinutes } : {})
  })
}

function readRun(store: TestStore, automationId: string, runId: string): AutomationRun {
  const run = store.listAutomationRuns(automationId).find((entry) => entry.id === runId)
  if (!run) {
    throw new Error('run missing')
  }
  return run
}

/** An observer the test drives: each observation exposes its options and settles on demand. */
function controllableObserver() {
  const observations: {
    options: AutomationRunObservationOptions
    settle: (observation: AutomationRunCompletionObservation) => void
  }[] = []
  const observer: AutomationRunTerminalObserver = {
    resolveRunTerminal: (run) => (run.terminalPaneKey ? 'handle-1' : null),
    observeCompletion: (_handle, options) =>
      new Promise((resolve, reject) => {
        observations.push({ options, settle: resolve })
        options.signal.addEventListener('abort', () => reject(new Error('aborted')))
      })
  }
  return { observer, observations }
}

describe('automation runs waiting for input', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'topo-automation-input-wait-'))
  })

  afterEach(async () => {
    await closeTestStores()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('waits for the user, notifies once, then keeps watching until the run completes', async () => {
    const store = await createStore()
    const automation = createAutomation(store, 90)
    const { observer, observations } = controllableObserver()
    const notified: AutomationRun[] = []
    const service = new AutomationService(store, {
      allowRemoteHostScheduling: true,
      terminalLauncher: { launch: async () => ({ ...LAUNCH_TARGET }), available: () => true },
      terminalObserver: { ...observer, onRunWaitingForInput: (run) => notified.push(run) }
    })
    const run = await runNowSettled(service, store, automation.id)
    await vi.waitFor(() => expect(observations).toHaveLength(1))
    const [observation] = observations
    expect(observation.options.inputWaitTimeoutMs).toBe(90 * 60 * 1000)
    const dispatchedAt = readRun(store, automation.id, run.id).dispatchedAt

    // ast-grep-ignore: test-no-wall-clock -- The store measures the wait against the live clock.
    const since = Date.now() - 5_000
    observation.options.onWaitingForInput?.({ kind: 'question', since, detail: 'Which branch?' })
    observation.options.onWaitingForInput?.({ kind: 'question', since, detail: 'Which branch?' })
    await vi.waitFor(() =>
      expect(readRun(store, automation.id, run.id)).toMatchObject({
        status: 'waiting_for_input',
        waitingForInput: { kind: 'question', since, detail: 'Which branch?' }
      })
    )
    expect(notified).toHaveLength(1)
    expect(notified[0].waitingForInput?.kind).toBe('question')

    observation.options.onWaitingForInput?.(null)
    await vi.waitFor(() => expect(readRun(store, automation.id, run.id).status).toBe('dispatched'))
    const resumed = readRun(store, automation.id, run.id)
    expect(resumed.waitingForInput).toBeUndefined()
    expect(resumed.dispatchedAt).toBe(dispatchedAt)
    expect(resumed.inputWaitMs).toBeGreaterThanOrEqual(5_000)

    observation.settle({ status: 'completed', error: null })
    await vi.waitFor(() => expect(readRun(store, automation.id, run.id).status).toBe('completed'))
    service.stop()
  })

  it('reattaches a waiting run after a restart without notifying again', async () => {
    const store = await createStore()
    const automation = createAutomation(store)
    const first = controllableObserver()
    const notified: AutomationRun[] = []
    const before = new AutomationService(store, {
      allowRemoteHostScheduling: true,
      terminalLauncher: { launch: async () => ({ ...LAUNCH_TARGET }), available: () => true },
      terminalObserver: { ...first.observer, onRunWaitingForInput: (run) => notified.push(run) }
    })
    const run = await runNowSettled(before, store, automation.id)
    await vi.waitFor(() => expect(first.observations).toHaveLength(1))
    // ast-grep-ignore: test-no-wall-clock -- The store measures the wait against the live clock.
    const since = Date.now() - 60_000
    first.observations[0].options.onWaitingForInput?.({ kind: 'approval', since, detail: null })
    await vi.waitFor(() =>
      expect(readRun(store, automation.id, run.id).status).toBe('waiting_for_input')
    )
    before.stop()

    const second = controllableObserver()
    const after = new AutomationService(store, {
      allowRemoteHostScheduling: true,
      terminalLauncher: { launch: async () => ({ ...LAUNCH_TARGET }), available: () => true },
      terminalObserver: {
        ...second.observer,
        onRunWaitingForInput: (waiting) => notified.push(waiting)
      }
    })
    after.start()
    await vi.waitFor(() => expect(second.observations).toHaveLength(1))
    const restored = second.observations[0].options
    expect(restored.run).toMatchObject({
      status: 'waiting_for_input',
      waitingForInput: { kind: 'approval', since }
    })
    // The restarted observer re-reports the same wait with a later start; the recorded one is kept.
    restored.onWaitingForInput?.({ kind: 'approval', since: since + 60_000, detail: null })
    second.observations[0].settle({ status: 'completed', error: null })
    await vi.waitFor(() => expect(readRun(store, automation.id, run.id).status).toBe('completed'))
    expect(notified).toHaveLength(1)
    after.stop()
  })
})

/** Run now acknowledges with the pending row; wait for its lane and read what the launch saved. */
async function runNowSettled(
  service: Pick<AutomationService, 'runNow' | 'runInAutomationLane'>,
  store: { listAutomationRuns: (automationId?: string) => readonly AutomationRun[] },
  automationId: string
): Promise<AutomationRun> {
  const run = await service.runNow(automationId)
  await service.runInAutomationLane(automationId, async () => undefined)
  return store.listAutomationRuns(automationId).find((entry) => entry.id === run.id) ?? run
}
