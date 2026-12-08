import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type {
  AutomationDispatchResult,
  AutomationRun
} from '../../../shared/automations/history/automation-run'
import type { AutomationStep } from '../../../shared/automations/workflow/automation-workflow-steps'
import type { PersistedState } from '../../../shared/topo-profiles/persisted-state-types'
import {
  createAutomationRun,
  updateAutomationRun,
  type AutomationRunOperations
} from '../../persistence/scheduling-automations/automation-run-operations'
import { AutomationWorkflowEngine } from './automation-workflow-engine'
import type { AutomationWorkflowStepLaunchRequest } from './automation-workflow-engine-deps'

function automationWith(steps: AutomationStep[]): Automation {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the engine reads only these fields.
  return {
    id: 'a1',
    name: 'Nightly',
    prompt: 'unused',
    agentId: 'claude',
    surface: 'chat',
    workspaceMode: 'existing',
    workspaceId: 'ws-1',
    steps
  } as Automation
}

function harness(
  steps: AutomationStep[],
  launch?: (
    request: AutomationWorkflowStepLaunchRequest
  ) => Promise<{ chatSessionId: string; workspaceId: string }>
) {
  const automation = automationWith(steps)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: run operations touch only these slices.
  const state = { automations: [automation], automationRuns: [] } as unknown as PersistedState
  const operations: AutomationRunOperations = {
    state,
    flush: () => {},
    recordManualRun: () => {},
    getWorkspaceDisplayName: () => null
  }
  const launches: AutomationWorkflowStepLaunchRequest[] = []
  const settled: AutomationDispatchResult[] = []
  const notified: AutomationRun[] = []
  let session = 0
  const launchStep = vi.fn(async (request: AutomationWorkflowStepLaunchRequest) => {
    launches.push(request)
    if (launch) {
      return await launch(request)
    }
    session += 1
    return { chatSessionId: request.previousSessionId ?? `chat-${session}`, workspaceId: 'ws-1' }
  })
  const write = async (result: AutomationDispatchResult) => updateAutomationRun(operations, result)
  const findRun = (runId: string) => state.automationRuns.find((run) => run.id === runId) ?? null
  const makeEngine = () =>
    new AutomationWorkflowEngine({
      findRun,
      readAutomation: () => automation,
      writeRun: write,
      settleRun: async (result) => {
        settled.push(result)
        return await write(result)
      },
      launchStep,
      inLane: (_id, operation) => operation(),
      notifyWaiting: (run) => notified.push(run)
    })
  const engine = makeEngine()
  const run = createAutomationRun(operations, automation, 1000, 'manual')
  return { engine, makeEngine, run, findRun, write, launches, launchStep, settled, notified, state }
}

/** Mirrors the ordinary pipeline dispatching the first step, then the watcher reporting it. */
async function dispatchFirstStep(h: ReturnType<typeof harness>, output: string) {
  await h.write({
    runId: h.run.id,
    status: 'dispatched',
    sessionKind: 'chat',
    chatSessionId: 'chat-0'
  })
  return await h.engine.intercept({
    runId: h.run.id,
    status: 'completed',
    chatSessionId: 'chat-0',
    outputSnapshot: { format: 'plain_text', content: output, capturedAt: 1, truncated: false }
  })
}

function completion(runId: string, output: string): AutomationDispatchResult {
  return {
    runId,
    status: 'completed',
    outputSnapshot: { format: 'plain_text', content: output, capturedAt: 2, truncated: false }
  }
}

async function settleLaunches(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve()
  }
  await new Promise((resolve) => setTimeout(resolve, 0))
}

afterEach(() => {
  vi.useRealTimers()
})

describe('AutomationWorkflowEngine', () => {
  it('runs agent steps in order, substituting earlier outputs and reusing the session', async () => {
    const h = harness([
      { id: 'plan', kind: 'agent', prompt: 'Plan it' },
      { id: 'build', kind: 'agent', prompt: 'Do: {{previous.output}}', continueSession: true },
      {
        id: 'review',
        kind: 'agent',
        prompt: 'Review {{steps.plan.output}} vs {{steps.build.output}}'
      }
    ])
    await dispatchFirstStep(h, 'the plan')
    await settleLaunches()
    expect(h.launches[0]?.prompt).toBe('Do: the plan')
    expect(h.launches[0]?.previousSessionId).toBe('chat-0')
    expect(h.findRun(h.run.id)?.status).toBe('dispatched')

    await h.engine.intercept(completion(h.run.id, 'built'))
    await settleLaunches()
    expect(h.launches[1]?.prompt).toBe('Review the plan vs built')
    expect(h.launches[1]?.previousSessionId).toBeNull()
    expect(h.launches[1]?.identity.id).not.toBe(h.launches[0]?.identity.id)

    const done = await h.engine.intercept(completion(h.run.id, 'looks good'))
    expect(done?.status).toBe('completed')
    expect(done?.outputSnapshot?.content).toBe('looks good')
    expect(done?.workflow?.records.map((record) => [record.status, record.output])).toEqual([
      ['completed', 'the plan'],
      ['completed', 'built'],
      ['completed', 'looks good']
    ])
  })

  it('treats a first prompt that never reached its agent as an ordinary failure', async () => {
    const h = harness([{ id: 'one', kind: 'agent', prompt: 'x' }])
    expect(
      await h.engine.intercept({ runId: h.run.id, status: 'dispatch_failed', error: 'no host' })
    ).toBeNull()
  })

  it('validates structured returns with up to two correction prompts', async () => {
    const h = harness([
      {
        id: 'triage',
        kind: 'agent',
        prompt: 'Triage',
        returns: {
          type: 'object',
          required: ['severity'],
          properties: { severity: { enum: ['low', 'high'] } }
        }
      },
      { id: 'act', kind: 'agent', prompt: 'Severity {{steps.triage.output.severity}}' }
    ])
    await dispatchFirstStep(h, 'not json')
    await settleLaunches()
    expect(h.launches).toHaveLength(1)
    expect(h.launches[0]?.prompt).toContain('did not include the required JSON result')
    expect(h.launches[0]?.previousSessionId).toBe('chat-0')
    expect(h.findRun(h.run.id)?.workflow?.records[0]?.corrections).toBe(1)

    await h.engine.intercept(completion(h.run.id, 'Here:\n```json\n{"severity":"high"}\n```'))
    await settleLaunches()
    const record = h.findRun(h.run.id)?.workflow?.records[0]
    expect(record?.status).toBe('completed')
    expect(record?.structured).toEqual({ severity: 'high' })
    expect(h.launches[1]?.prompt).toBe('Severity high')
  })

  it('pauses after the corrections run out, and resume retries with a fresh identity', async () => {
    const h = harness([
      { id: 'triage', kind: 'agent', prompt: 'Triage', returns: { type: 'object' } },
      { id: 'next', kind: 'agent', prompt: 'next' }
    ])
    await dispatchFirstStep(h, 'nope')
    await settleLaunches()
    await h.engine.intercept(completion(h.run.id, 'still nope'))
    await settleLaunches()
    const paused = await h.engine.intercept(completion(h.run.id, '[1]'))
    expect(paused?.status).toBe('paused')
    expect(paused?.error).toContain('after 2 corrections')
    expect(paused?.workflow?.records[0]?.status).toBe('failed')
    expect(h.engine.ownsRun(paused!)).toBe(true)

    const identities = h.launches.map((launch) => launch.identity.id)
    const resumed = await h.engine.resume(h.run.id)
    expect(resumed.status).toBe('dispatching')
    await settleLaunches()
    const retry = h.launches.at(-1)
    expect(retry?.prompt.startsWith('Triage')).toBe(true)
    expect(identities).not.toContain(retry?.identity.id)
    expect(h.findRun(h.run.id)?.workflow?.records[0]?.attempt).toBe(1)
    expect(h.findRun(h.run.id)?.status).toBe('dispatched')
  })

  it('pauses a step whose launch fails and only resumes paused runs', async () => {
    let fail = true
    const h = harness(
      [
        { id: 'one', kind: 'agent', prompt: 'one' },
        { id: 'two', kind: 'agent', prompt: 'two' }
      ],
      async () => {
        if (fail) {
          throw new Error('host offline')
        }
        return { chatSessionId: 'chat-9', workspaceId: 'ws-1' }
      }
    )
    await dispatchFirstStep(h, 'ok')
    await settleLaunches()
    expect(h.findRun(h.run.id)?.status).toBe('paused')
    expect(h.findRun(h.run.id)?.error).toBe('host offline')
    fail = false
    await h.engine.resume(h.run.id)
    await settleLaunches()
    expect(h.findRun(h.run.id)?.status).toBe('dispatched')
    await expect(h.engine.resume(h.run.id)).rejects.toThrow('Only a paused')
  })

  it('waits at an approval step, notifies, and continues on an approving choice', async () => {
    const h = harness([
      { id: 'draft', kind: 'agent', prompt: 'draft' },
      { id: 'gate', kind: 'approval', title: 'Ship it?' },
      { id: 'ship', kind: 'agent', prompt: 'Ship ({{previous.output}})' }
    ])
    const waiting = await dispatchFirstStep(h, 'drafted')
    expect(waiting?.status).toBe('waiting_for_input')
    expect(waiting?.waitingForInput).toMatchObject({
      kind: 'workflow_approval',
      detail: 'Ship it?'
    })
    expect(h.notified).toHaveLength(1)
    expect(h.engine.ownsRun(waiting!)).toBe(true)
    await expect(h.engine.approve(h.run.id, 'maybe')).rejects.toThrow(
      'Choose one of: Approve, Reject'
    )

    await h.engine.approve(h.run.id, 'approve')
    await settleLaunches()
    expect(h.launches[0]?.prompt).toBe('Ship (Approve)')
    expect(h.findRun(h.run.id)?.workflow?.records[1]?.choice).toBe('Approve')
  })

  it('stops the run on a stop choice', async () => {
    const h = harness([
      { id: 'draft', kind: 'agent', prompt: 'draft' },
      { id: 'gate', kind: 'approval', title: 'Ship it?' }
    ])
    await dispatchFirstStep(h, 'drafted')
    const stopped = await h.engine.approve(h.run.id, 'Reject')
    expect(stopped.status).toBe('cancelled')
    expect(stopped.error).toBe('Stopped at "Ship it?": Reject.')
  })

  it('stops an approval that times out, including one restored after a restart', async () => {
    vi.useFakeTimers({ now: 10_000 })
    const h = harness([
      { id: 'draft', kind: 'agent', prompt: 'draft' },
      { id: 'gate', kind: 'approval', title: 'Ship it?', timeoutMinutes: 5 }
    ])
    await dispatchFirstStep(h, 'drafted')
    h.engine.dispose()
    const restarted = h.makeEngine()
    restarted.start(h.state.automationRuns)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    const run = h.findRun(h.run.id)
    expect(run?.status).toBe('cancelled')
    expect(run?.error).toContain('No one answered "Ship it?" in time')
    expect(run?.workflow?.records[1]?.status).toBe('cancelled')
  })

  it('resumes a run interrupted while launching a later step with the same identity', async () => {
    let release: (() => void) | undefined
    const h = harness(
      [
        { id: 'one', kind: 'agent', prompt: 'one' },
        { id: 'two', kind: 'agent', prompt: 'two' }
      ],
      () =>
        new Promise((resolve) => {
          release = () => resolve({ chatSessionId: 'chat-2', workspaceId: 'ws-1' })
        })
    )
    await dispatchFirstStep(h, 'ok')
    await settleLaunches()
    const interrupted = h.findRun(h.run.id)!
    expect(interrupted.status).toBe('dispatching')
    expect(h.engine.ownsRun(interrupted)).toBe(true)
    // Topo stops before the launch reports back.
    h.engine.dispose()
    const restarted = h.makeEngine()
    restarted.start(h.state.automationRuns)
    await settleLaunches()
    expect(h.launches).toHaveLength(2)
    expect(h.launches[1]?.identity).toEqual(h.launches[0]?.identity)
    release?.()
    await settleLaunches()
    const resumed = h.findRun(h.run.id)
    expect(resumed?.status).toBe('dispatched')
    expect(resumed?.workflow?.records.map((record) => record.status)).toEqual([
      'completed',
      'running'
    ])
  })

  it('cancels a paused run and refuses one still starting', async () => {
    const h = harness([{ id: 'one', kind: 'agent', prompt: 'one' }])
    await h.write({ runId: h.run.id, status: 'dispatching' })
    await expect(h.engine.cancel(h.run.id)).rejects.toThrow('still starting')
    await h.write({ runId: h.run.id, status: 'dispatched', chatSessionId: 'chat-0' })
    await h.engine.intercept({ runId: h.run.id, status: 'dispatch_failed', error: 'turn failed' })
    expect(h.findRun(h.run.id)?.status).toBe('paused')
    const cancelled = await h.engine.cancel(h.run.id)
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.workflow?.records[0]?.status).toBe('cancelled')
    await expect(h.engine.cancel(h.run.id)).rejects.toThrow('already finished')
  })

  it('leaves single-prompt runs to the ordinary result path', async () => {
    const h = harness([])
    expect(h.run.workflow).toBeUndefined()
    expect(await h.engine.intercept(completion(h.run.id, 'done'))).toBeNull()
  })
})
