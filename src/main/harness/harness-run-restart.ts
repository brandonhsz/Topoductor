import type { HarnessNode } from '../../shared/harness/harness-flow-types'
import type { HarnessRun, HarnessRunStep } from '../../shared/harness/harness-run-types'
import { HarnessRunEngine } from './harness-run-engine'

export const HARNESS_RUN_INTERRUPTED = 'Topo se cerró mientras esta ejecución corría.'
const RESUMABLE = `${HARNESS_RUN_INTERRUPTED} Reanúdala para seguir desde los pasos que quedaron en curso.`
const INTERRUPTED_STEP = 'Interrumpido: Topo se cerró.'

/** A run that was live when Topo quit: its steps in flight stop, and the nodes they ran are kept to resume from. */
export function interruptHarnessRun(run: HarnessRun): HarnessRun {
  if (run.status !== 'running' && run.status !== 'waiting') {
    return run
  }
  const endedAt = run.updatedAt
  const inFlight = run.steps.filter(
    (step) => step.status === 'running' || step.status === 'waiting'
  )
  const interruptedNodeIds = [
    ...new Set([
      ...inFlight.map((step) => step.nodeId),
      ...run.pending.map((decision) => decision.nodeId)
    ])
  ]
  return {
    ...run,
    status: 'stopped',
    pending: [],
    chatTasks: [],
    steps: run.steps.map((step) =>
      inFlight.includes(step)
        ? { ...step, status: 'stopped', error: step.error ?? INTERRUPTED_STEP, endedAt }
        : step
    ),
    interruptedNodeIds,
    error: run.error ?? (interruptedNodeIds.length > 0 ? RESUMABLE : HARNESS_RUN_INTERRUPTED)
  }
}

export type HarnessResumePoint = {
  nodes: HarnessNode[]
  /** Visit counts that make each resumed node run again as the visit Topo's quit interrupted. */
  visits: Map<string, number>
  stepCounter: number
  /** Steps each resumed node already finished in that visit. */
  doneSteps: Map<string, HarnessRunStep[]>
}

/** Where an interrupted run continues; null when none of its in-flight nodes is still in its flow. */
export function harnessResumePoint(
  run: HarnessRun,
  nodeIds: readonly string[]
): HarnessResumePoint | null {
  const nodes = [...new Set(nodeIds)].flatMap(
    (nodeId) => run.flow.nodes.find((node) => node.id === nodeId) ?? []
  )
  if (nodes.length === 0) {
    return null
  }
  const visits = new Map<string, number>()
  const prefix = `${run.id}-s`
  let stepCounter = 0
  for (const step of run.steps) {
    visits.set(step.nodeId, step.visit)
    const counter = step.id.startsWith(prefix) ? Number(step.id.slice(prefix.length)) : Number.NaN
    if (Number.isInteger(counter) && counter > stepCounter) {
      stepCounter = counter
    }
  }
  const doneSteps = new Map<string, HarnessRunStep[]>()
  for (const node of nodes) {
    const visit = visits.get(node.id) ?? 1
    doneSteps.set(
      node.id,
      run.steps.filter(
        (step) => step.nodeId === node.id && step.visit === visit && step.status === 'done'
      )
    )
    visits.set(node.id, Math.max(0, visit - 1))
  }
  return { nodes, visits, stepCounter, doneSteps }
}

/** An engine that continues a run Topo's quit interrupted instead of starting it. */
export class ResumedHarnessRunEngine extends HarnessRunEngine {
  private readonly doneSteps = new Map<string, HarnessRunStep[]>()

  /** Its in-flight nodes run again at the same visit. False, with the run untouched, when none
   *  of them is still in its flow. */
  resume(nodeIds: readonly string[]): boolean {
    const point = harnessResumePoint(this.run, nodeIds)
    if (!point) {
      return false
    }
    point.visits.forEach((visit, nodeId) => this.visits.set(nodeId, visit))
    point.doneSteps.forEach((steps, nodeId) => this.doneSteps.set(nodeId, steps))
    this.stepCounter = point.stepCounter
    this.run.status = 'running'
    this.run.error = null
    delete this.run.interruptedNodeIds
    for (const node of point.nodes) {
      this.launchNode(node)
    }
    this.touch()
    return true
  }

  /** Taken once, by the node's first run after the resume. */
  takeResumedSteps(nodeId: string): HarnessRunStep[] {
    const steps = this.doneSteps.get(nodeId) ?? []
    this.doneSteps.delete(nodeId)
    return steps
  }
}
