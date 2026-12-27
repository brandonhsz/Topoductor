import { defineMethod } from '../../core'
import {
  HarnessAnswerParams,
  HarnessCompleteParams,
  HarnessGuardParams,
  HarnessStartParams,
  HarnessStatusParams,
  HarnessSubagentResultParams,
  HarnessWaitParams
} from '../../../../../shared/rpc-contract/harness-params'
import {
  harnessChatStatus,
  type HarnessChatStatus
} from '../../../../../shared/harness/harness-chat-status'
import type { HarnessRun } from '../../../../../shared/harness/harness-run-types'
import { harnessChatInstructions } from '../../../../../shared/harness/harness-chat-instructions'
import {
  harnessFlowProblems,
  harnessStartFieldProblems
} from '../../../../../shared/harness/harness-flow-problems'
import { getHarnessFlow } from '../../../../harness/harness-flow-store'
import type { HarnessSubagentResult } from '../../../../../shared/harness/harness-subagent-contract'
import { harnessEditDenial } from '../../../../harness/harness-edit-guard'
import {
  getHarnessRunService,
  type HarnessChatRuns
} from '../../../../harness/harness-run-registry'
import type { TopoRuntimeService } from '../../../topo-runtime'
import { callerWorkspace } from './harness-caller-workspace'

const DEFAULT_WAIT_MS = 5 * 60 * 1000

function requireService(): HarnessChatRuns {
  const service = getHarnessRunService()
  if (!service) {
    throw new Error('harness_unavailable')
  }
  return service
}

async function callerRun(
  runtime: TopoRuntimeService,
  params: { sessionId?: string; worktreeId?: string }
): Promise<{ service: HarnessChatRuns; run: HarnessRun }> {
  const service = requireService()
  const worktreeId = await callerWorkspace(runtime, params)
  const run = await service.findChatRun({ sessionId: params.sessionId ?? null, worktreeId })
  if (!run) {
    throw new Error('harness_no_run: no chat-driven Harness flow is running for this workspace')
  }
  if (params.sessionId) {
    service.bindChatSession(run.id, params.sessionId)
  }
  return { service, run }
}

function hasWorkForChat(run: HarnessRun): boolean {
  return (
    run.chatTasks.length > 0 ||
    run.pending.length > 0 ||
    (run.status !== 'running' && run.status !== 'waiting')
  )
}

export type HarnessStartResult = { instructions: string; status: HarnessChatStatus }

export const HARNESS_METHODS = [
  defineMethod({
    name: 'harness.start',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: HarnessStartParams,
    handler: async (params, { runtime }): Promise<HarnessStartResult> => {
      const service = requireService()
      const worktreeId = await callerWorkspace(runtime, params)
      if (!worktreeId) {
        throw new Error('harness_no_workspace: run it inside a workspace chat or pass --worktree')
      }
      // A run Topo's quit interrupted never blocks a new one, and is not resumed by starting one.
      const caller = { sessionId: params.sessionId ?? null, worktreeId }
      if (await service.findChatRun(caller, { resumeInterrupted: false })) {
        throw new Error('harness_run_active: this workspace already drives a Harness flow')
      }
      const flow = await getHarnessFlow(params.flowId)
      if (!flow) {
        throw new Error(`harness_flow_not_found: ${params.flowId}`)
      }
      const fields = params.fields ?? {}
      const problems = [...harnessFlowProblems(flow), ...harnessStartFieldProblems(flow, fields)]
      if (problems.length > 0) {
        throw new Error(`harness_invalid_start: ${problems.join(' ')}`)
      }
      const run = await service.start({
        flowId: flow.id,
        worktreeId,
        fields,
        mode: 'chat',
        chatSessionId: params.sessionId ?? null
      })
      return { instructions: harnessChatInstructions(run.flow), status: harnessChatStatus(run) }
    }
  }),
  defineMethod({
    name: 'harness.guard',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: HarnessGuardParams,
    handler: async (params, { runtime }): Promise<{ reason: string | null }> => {
      const worktreeId = await callerWorkspace(runtime, params)
      return {
        reason: harnessEditDenial(params.tool, { sessionId: params.sessionId ?? null, worktreeId })
      }
    }
  }),
  defineMethod({
    name: 'harness.status',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: HarnessStatusParams,
    handler: async (params, { runtime }): Promise<HarnessChatStatus> =>
      harnessChatStatus((await callerRun(runtime, params)).run)
  }),
  defineMethod({
    name: 'harness.complete',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: HarnessCompleteParams,
    handler: async (params, { runtime }): Promise<HarnessChatStatus> => {
      const { service, run } = await callerRun(runtime, params)
      const task = run.chatTasks.find((entry) => entry.id === params.taskId)
      if (task?.delivery === 'subagent') {
        throw new Error(
          `harness_subagent_required: ${params.taskId} completes when you launch its subagent with the exact prompt`
        )
      }
      const accepted = service.completeChat(run.id, {
        taskId: params.taskId,
        output: params.output,
        outcome: params.outcome ?? null
      })
      if (!accepted) {
        throw new Error(`harness_unknown_task: ${params.taskId} is not an open task of this flow`)
      }
      return harnessChatStatus(run)
    }
  }),
  defineMethod({
    name: 'harness.wait',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: HarnessWaitParams,
    handler: async (params, { runtime }): Promise<HarnessChatStatus> => {
      const { service, run } = await callerRun(runtime, params)
      const deadline = Date.now() + (params.timeoutMs ?? DEFAULT_WAIT_MS)
      let current: HarnessRun | null = run
      while (current && !hasWorkForChat(current) && Date.now() < deadline) {
        current = await service.waitForChange(run.id, deadline - Date.now())
      }
      return harnessChatStatus(current ?? run)
    }
  }),
  defineMethod({
    name: 'harness.answer',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: HarnessAnswerParams,
    handler: async (params, { runtime }): Promise<HarnessChatStatus> => {
      const { service, run } = await callerRun(runtime, params)
      if (!run.pending.some((decision) => decision.id === params.decisionId)) {
        throw new Error(`harness_unknown_decision: ${params.decisionId} is not pending`)
      }
      service.answer(run.id, {
        decisionId: params.decisionId,
        choice: params.choice ?? null,
        text: params.text ?? '',
        fields: params.fields ?? {}
      })
      return harnessChatStatus(run)
    }
  }),
  defineMethod({
    name: 'harness.subagentResult',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: HarnessSubagentResultParams,
    handler: async (params, { runtime }): Promise<HarnessSubagentResult> => {
      const { service, run } = await callerRun(runtime, params)
      return service.completeSubagent(run.id, params.prompt, params.output)
    }
  })
]
