import { defineMethod } from '../../core'
import {
  HarnessRunAnswerParams,
  HarnessRunParams,
  HarnessRunsListParams
} from '../../../../../shared/rpc-contract/harness-params'
import type { HarnessRun, HarnessRunSummary } from '../../../../../shared/harness/harness-run-types'
import {
  getHarnessRunService,
  type HarnessChatRuns
} from '../../../../harness/harness-run-registry'

function requireService(): HarnessChatRuns {
  const service = getHarnessRunService()
  if (!service) {
    throw new Error('harness_unavailable')
  }
  return service
}

async function requireRun(service: HarnessChatRuns, runId: string): Promise<HarnessRun> {
  const run = await service.get(runId)
  if (!run) {
    throw new Error(`harness_run_not_found: ${runId}`)
  }
  return run
}

/** The desktop Workflows runs list, for a person steering runs from another device (the phone). */
export const HARNESS_RUN_METHODS = [
  defineMethod({
    name: 'harness.runs.list',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: HarnessRunsListParams,
    handler: (): Promise<HarnessRunSummary[]> => requireService().list()
  }),
  defineMethod({
    name: 'harness.runs.get',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: HarnessRunParams,
    handler: (params): Promise<HarnessRun> => requireRun(requireService(), params.runId)
  }),
  defineMethod({
    name: 'harness.runs.answer',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: HarnessRunAnswerParams,
    handler: async (params): Promise<HarnessRun> => {
      const service = requireService()
      const run = await requireRun(service, params.runId)
      if (!run.pending.some((decision) => decision.id === params.decisionId)) {
        throw new Error(`harness_unknown_decision: ${params.decisionId} is not pending`)
      }
      service.answer(run.id, {
        decisionId: params.decisionId,
        choice: params.choice ?? null,
        text: params.text ?? '',
        fields: params.fields ?? {}
      })
      return requireRun(service, run.id)
    }
  }),
  defineMethod({
    name: 'harness.runs.stop',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: HarnessRunParams,
    handler: async (params): Promise<{ stopped: string }> => {
      const service = requireService()
      await requireRun(service, params.runId)
      service.stop(params.runId)
      return { stopped: params.runId }
    }
  })
]
