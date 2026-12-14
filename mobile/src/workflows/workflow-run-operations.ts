// The RPCs the phone's Workflows tab uses: the desktop runs list, a run's steps, its «Your turn»
// answer and Stop. Older hosts refuse them, which the tab shows as needing a newer Topo.
import * as z from 'zod'
import type { RpcMethodName } from '../../../src/shared/rpc-contract/rpc-params-catalog.generated'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import {
  rpcResultVariant,
  type NamedRpcResultReader
} from '../transport/rpc/rpc-operation-result-reader'

const RunStatusSchema = z.enum(['running', 'waiting', 'completed', 'failed', 'stopped'])

export type PhoneWorkflowRunStatus = z.output<typeof RunStatusSchema>

const RunSummarySchema = z.looseObject({
  id: z.string(),
  flowId: z.string(),
  flowName: z.string().catch(''),
  worktreeId: z.string().catch(''),
  // A status this app doesn't know reads as running, never as done.
  status: RunStatusSchema.catch('running'),
  pendingCount: z.number().catch(0),
  createdAt: z.number().catch(0),
  updatedAt: z.number().catch(0)
})

export type PhoneWorkflowRunSummary = z.output<typeof RunSummarySchema>

const StepSchema = z.looseObject({
  id: z.string(),
  title: z.string().catch(''),
  status: z.enum(['running', 'waiting', 'done', 'failed', 'stopped']).catch('running'),
  agent: z.string().nullable().catch(null),
  output: z.string().catch(''),
  outcome: z.string().nullable().catch(null),
  error: z.string().nullable().catch(null),
  startedAt: z.number().catch(0),
  endedAt: z.number().nullable().catch(null)
})

export type PhoneWorkflowStep = z.output<typeof StepSchema>

const DecisionSchema = z.looseObject({
  id: z.string(),
  title: z.string().catch(''),
  prompt: z.string().catch(''),
  context: z.array(z.looseObject({ key: z.string(), value: z.string() })).catch([]),
  /** Empty means a free-text answer with a single Continue. */
  choices: z.array(z.string()).catch([]),
  // Start fields a restart re-asks; the phone answers those on the desktop.
  fields: z.array(z.unknown()).catch([]),
  createdAt: z.number().catch(0)
})

export type PhoneWorkflowDecision = z.output<typeof DecisionSchema>

const RunSchema = z.looseObject({
  id: z.string(),
  flowName: z.string().catch(''),
  worktreeId: z.string().catch(''),
  status: RunStatusSchema.catch('running'),
  steps: z.array(StepSchema).catch([]),
  pending: z.array(DecisionSchema).catch([]),
  error: z.string().nullable().catch(null),
  createdAt: z.number().catch(0),
  updatedAt: z.number().catch(0)
})

export type PhoneWorkflowRun = z.output<typeof RunSchema>

function operation<Method extends RpcMethodName, Variant extends string, Value>(
  method: Method,
  read: NamedRpcResultReader<Variant, Value>
) {
  return bindDeferredRpcOperation(
    defineRpcOperation({
      name: method,
      method,
      acceptance: 'require-result-or-throw-message',
      barrier: 'after-caller-barrier',
      read
    })
  )
}

export const workflowRunsListRead = operation(
  'harness.runs.list',
  rpcResultVariant('workflow-runs', z.array(RunSummarySchema))
)
export const workflowRunRead = operation(
  'harness.runs.get',
  rpcResultVariant('workflow-run', RunSchema)
)
export const workflowRunAnswer = operation(
  'harness.runs.answer',
  rpcResultVariant('workflow-run-answered', RunSchema)
)
export const workflowRunStop = operation(
  'harness.runs.stop',
  rpcResultVariant('workflow-run-stopped', z.unknown())
)
