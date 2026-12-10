import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_HARNESS_PROJECT } from '../../shared/harness/harness-flow-normalize'
import type { HarnessFlow, HarnessNode } from '../../shared/harness/harness-flow-types'
import type { HarnessRun, HarnessRunStep } from '../../shared/harness/harness-run-types'
import type { HarnessAgentLauncher } from './harness-agent-launcher'
import { HarnessRunEngine } from './harness-run-engine'
import { HarnessRunService } from './harness-run-service'
import {
  HARNESS_RUN_INTERRUPTED,
  interruptHarnessRun,
  ResumedHarnessRunEngine
} from './harness-run-restart'

const env = vi.hoisted(() => ({ userData: '' }))
vi.mock('../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ getPath: () => env.userData })
}))

const at = { x: 0, y: 0 }
const noAgents: HarnessAgentLauncher = () => Promise.reject(new Error('no agents here'))

function flowOf(nodes: HarnessNode[], edges: [string, string, string?][]): HarnessFlow {
  return {
    schemaVersion: 1,
    id: 'f',
    name: 'Prueba',
    description: '',
    scope: { kind: 'global' },
    basedOnFlowId: null,
    defaultAgent: 'claude',
    sharedInstructions: '',
    project: EMPTY_HARNESS_PROJECT,
    nodes: [
      { kind: 'start', id: 'start', title: 'Inicio', block: '', position: at, fields: [] },
      { kind: 'end', id: 'fin', title: 'Fin', block: '', position: at },
      ...nodes
    ],
    edges: edges.map(([source, target, label = '']) => ({
      id: `${source}-${target}`,
      source,
      target,
      label,
      when: null
    })),
    updatedAt: 0
  }
}

function chatFlow(): HarnessFlow {
  return flowOf(
    [
      {
        kind: 'agent',
        id: 'idea',
        title: 'Idea',
        block: '',
        position: at,
        agent: null,
        prompt: 'Describe la idea',
        reuseSession: false,
        runner: 'chat',
        allowEdits: false,
        inputs: [],
        outputKey: 'idea',
        joinAll: false,
        maxVisits: 5,
        limitTarget: null
      }
    ],
    [
      ['start', 'idea'],
      ['idea', 'fin']
    ]
  )
}

function runOf(flow: HarnessFlow, extra: Partial<HarnessRun> = {}): HarnessRun {
  return {
    id: 'run',
    mode: 'chat',
    chatSessionId: 's1',
    chatTasks: [],
    flowId: flow.id,
    flowName: flow.name,
    flow,
    worktreeId: 'wt',
    status: 'running',
    vars: {},
    steps: [],
    pending: [],
    error: null,
    createdAt: 1,
    updatedAt: 1,
    ...extra
  }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) {
    await Promise.resolve()
  }
}

/** A chat run as Topo saved it while its chat worked on the Idea step. */
async function runAtQuit(): Promise<HarnessRun> {
  const run = runOf(chatFlow())
  new HarnessRunEngine(run, { launch: noAgents, onChange: () => {} }).start()
  await settle()
  expect(run.chatTasks.map((task) => task.id)).toEqual(['run-c1'])
  return run
}

function persist(runs: HarnessRun[]): void {
  writeFileSync(join(env.userData, 'harness-runs.json'), JSON.stringify({ version: 1, runs }))
}

function stored(): HarnessRun[] {
  return JSON.parse(readFileSync(join(env.userData, 'harness-runs.json'), 'utf8')).runs
}

function newService(): HarnessRunService {
  return new HarnessRunService(noAgents, () => {})
}

beforeEach(() => {
  env.userData = mkdtempSync(join(tmpdir(), 'topo-harness-restart-'))
})

afterEach(() => {
  rmSync(env.userData, { recursive: true, force: true })
})

describe('Harness runs across a Topo restart', () => {
  it('stops a run Topo quit during, keeping the nodes it had in flight', async () => {
    const run = interruptHarnessRun(await runAtQuit())

    expect(run.status).toBe('stopped')
    expect(run.interruptedNodeIds).toEqual(['idea'])
    expect(run.chatTasks).toEqual([])
    expect(run.steps.map((step) => [step.nodeId, step.status])).toEqual([
      ['start', 'done'],
      ['idea', 'stopped']
    ])
    expect(run.error).toContain('Reanúdala')
  })

  it('resumes when its chat comes back, with fresh task ids', async () => {
    persist([await runAtQuit()])
    const service = newService()
    expect((await service.list())[0]).toMatchObject({ status: 'stopped', resumable: true })

    const run = await service.findChatRun({ sessionId: 's1', worktreeId: 'wt' })

    expect(run?.status).toBe('running')
    expect(run?.error).toBeNull()
    expect(run?.chatTasks.map((task) => task.id)).toEqual(['run-r1-c1'])
    // The step runs again as the same visit, not a new round.
    expect(run?.steps.at(-1)).toMatchObject({ nodeId: 'idea', visit: 1, status: 'running' })
    // A report for the task from before the quit never answers the new one.
    expect(service.completeChat('run', { taskId: 'run-c1', output: 'x', outcome: null })).toBe(
      false
    )
    expect(
      service.completeChat('run', { taskId: 'run-r1-c1', output: 'Idea v1', outcome: null })
    ).toBe(true)
    await settle()
    expect(run?.status).toBe('completed')
    expect(run?.vars.idea).toBe('Idea v1')
  })

  it('resumes again after a second restart, saved on quit', async () => {
    persist([await runAtQuit()])
    const first = newService()
    await first.findChatRun({ sessionId: 's1', worktreeId: null })
    first.flush()
    expect(stored()[0]).toMatchObject({ status: 'running', resumeCount: 1 })

    const second = newService()
    const run = await second.findChatRun({ sessionId: null, worktreeId: 'wt' })

    expect(run?.chatTasks.map((task) => task.id)).toEqual(['run-r2-c1'])
    expect(run?.steps.filter((step) => step.nodeId === 'idea').map((s) => s.status)).toEqual([
      'stopped',
      'stopped',
      'running'
    ])
  })

  it('does not resume when a new run starts, nor once a later run took the workspace', async () => {
    const interrupted = await runAtQuit()
    const later = runOf(chatFlow(), {
      id: 'later',
      chatSessionId: 's2',
      status: 'completed',
      createdAt: 2
    })
    persist([interrupted, later])
    const service = newService()

    expect(
      await service.findChatRun({ sessionId: 's1', worktreeId: 'wt' }, { resumeInterrupted: false })
    ).toBeNull()
    expect(await service.findChatRun({ sessionId: null, worktreeId: 'wt' })).toBeNull()
    expect((await service.get('run'))?.status).toBe('stopped')
    // Its own chat, or a person, can still resume it.
    expect(await service.resume('run')).toBe(true)
  })

  it('refuses to resume a run that finished or has no step in flight', async () => {
    persist([
      runOf(chatFlow(), { status: 'completed' }),
      runOf(chatFlow(), { id: 'idle', createdAt: 0 })
    ])
    const service = newService()

    expect(await service.resume('run')).toBe(false)
    expect(await service.resume('idle')).toBe(false)
    expect((await service.get('idle'))?.error).toBe(HARNESS_RUN_INTERRUPTED)
  })

  it('reruns only the waves a resume has not closed', async () => {
    const flow = flowOf(
      [
        {
          kind: 'waves',
          id: 'olas',
          title: 'Ejecución',
          block: '',
          position: at,
          planKey: 'plan',
          roles: [{ name: 'Lógica', agent: null, prompt: 'Rol lógica', paths: [] }],
          verifyCommand: '',
          checkpointEachWave: false,
          runner: 'topo',
          allowEdits: true,
          inputs: [],
          outputKey: 'olas',
          joinAll: false,
          maxVisits: 5,
          limitTarget: null
        }
      ],
      [
        ['start', 'olas'],
        ['olas', 'fin']
      ]
    )
    const plan = JSON.stringify({
      tasks: [
        { id: 'T1', role: 'Lógica', title: 'primera', wave: 0, files: ['a.ts'] },
        { id: 'T2', role: 'Lógica', title: 'segunda', wave: 1, files: ['b.ts'] }
      ]
    })
    const step = (id: number, extra: Partial<HarnessRunStep>): HarnessRunStep => ({
      id: `run-s${id}`,
      nodeId: 'olas',
      taskId: null,
      title: '',
      visit: 1,
      status: 'done',
      agent: 'claude',
      session: null,
      output: '',
      outcome: null,
      error: null,
      startedAt: 0,
      endedAt: 0,
      ...extra
    })
    const atQuit = runOf(flow, {
      mode: 'orchestrated',
      vars: { plan: `\`\`\`json\n${plan}\n\`\`\`` },
      steps: [
        { ...step(1, { nodeId: 'start' }), agent: null },
        step(2, { taskId: 'T1', output: '## Resumen\nT1 hecho' }),
        step(3, { taskId: 'oleada-0', output: '## Diff real\na.ts cambió' }),
        step(4, { taskId: 'T2', status: 'running' })
      ]
    })
    const prompts: string[] = []
    const launch: HarnessAgentLauncher = async (request) => {
      prompts.push(request.prompt)
      return { ok: true, text: '## Resumen\nT2 hecho\n## Diff real\nb.ts cambió' }
    }
    const run = interruptHarnessRun(atQuit)
    const engine = new ResumedHarnessRunEngine(run, { launch, onChange: () => {} })

    expect(engine.resume(run.interruptedNodeIds ?? [])).toBe(true)
    await settle()

    expect(run.status).toBe('completed')
    expect(prompts.some((prompt) => prompt.includes('primera'))).toBe(false)
    expect(prompts.some((prompt) => prompt.includes('segunda'))).toBe(true)
    expect(run.vars.olas).toContain('T1 hecho')
    expect(run.vars.olas).toContain('a.ts cambió')
    expect(run.vars.olas).toContain('b.ts cambió')
  })
})
