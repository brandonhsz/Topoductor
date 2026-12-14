import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import {
  parseAutomationSteps,
  type AutomationStep
} from '../../shared/automations/workflow/automation-workflow-steps'
import {
  AUTOMATION_WORKFLOW_RUNTIME_CAPABILITY,
  AUTOMATION_WORKFLOW_UPDATE_REQUIRED_MESSAGE
} from '../../shared/automations/automation-runtime-capabilities'
import type { RuntimeStatus } from '../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { CommandHandler } from '../dispatch/dispatch'
import { formatAutomationRun } from './automation-format'
import { printResult } from '../output/command-result-output'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { automationRunsRpc, readAllAutomationRuns } from './automation-runs-paging'
import type { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'

/** `--steps-file` as validated steps: a JSON list, or an object with a `steps` list. */
export function readAutomationStepsFlag(
  flags: Map<string, string | boolean>,
  cwd: string
): AutomationStep[] | undefined {
  const path = getOptionalStringFlag(flags, 'steps-file')
  if (path === undefined) {
    return undefined
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(resolve(cwd, path), 'utf8'))
  } catch (error) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Could not read --steps-file ${path}: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  const raw =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'steps' in parsed
      ? parsed.steps
      : parsed
  try {
    return parseAutomationSteps(raw, null)
  } catch (error) {
    throw new RuntimeClientError(
      'invalid_argument',
      error instanceof Error ? error.message : String(error)
    )
  }
}

/** Create/edit fields for `--steps-file`; workflows run in Chat, and create defaults --prompt to the first step's. */
export async function automationStepsFields(
  flags: Map<string, string | boolean>,
  cwd: string,
  client: RuntimeClient,
  options: { keepPrompt?: boolean } = {}
): Promise<{
  steps?: AutomationStep[]
  launchSetupPatch?: { surface: 'chat' }
  prompt?: string
}> {
  const steps = readAutomationStepsFlag(flags, cwd)
  if (!steps) {
    return {}
  }
  await assertAutomationWorkflowSupported(client)
  const first = steps[0]
  return {
    steps,
    ...(steps.length ? { launchSetupPatch: { surface: 'chat' } } : {}),
    ...(!options.keepPrompt && first?.kind === 'agent'
      ? { prompt: getOptionalStringFlag(flags, 'prompt') ?? first.prompt }
      : {})
  }
}

export async function assertAutomationWorkflowSupported(client: RuntimeClient): Promise<void> {
  const capabilities = (await client.call<RuntimeStatus>('status.get')).result.capabilities ?? []
  if (!capabilities.includes(AUTOMATION_WORKFLOW_RUNTIME_CAPABILITY)) {
    throw new RuntimeClientError(
      'incompatible_runtime',
      AUTOMATION_WORKFLOW_UPDATE_REQUIRED_MESSAGE
    )
  }
}

/** The run's automation: `--id` when given, else looked up from the run history. */
async function resolveRunAutomation(
  client: RuntimeClient,
  flags: Map<string, string | boolean>,
  runId: string
): Promise<string> {
  const automationId = getOptionalStringFlag(flags, 'id')
  if (automationId) {
    return automationId
  }
  const { result } = await readAllAutomationRuns(automationRunsRpc(client), undefined)
  const run = result.runs.find((entry) => entry.id === runId)
  if (!run) {
    throw new RuntimeClientError('not_found', `Automation run not found: ${runId}`)
  }
  return run.automationId
}

function runControlHandler(
  method: 'automation.runResume' | 'automation.runCancel' | 'automation.runApprove'
): CommandHandler {
  return async ({ flags, client, json }) => {
    await assertAutomationWorkflowSupported(client)
    const runId = getRequiredStringFlag(flags, 'run-id')
    const automationId = await resolveRunAutomation(client, flags, runId)
    const result = await client.call<{ run: AutomationRun }>(method, {
      automationId,
      runId,
      ...(method === 'automation.runApprove'
        ? { choice: getRequiredStringFlag(flags, 'choice') }
        : {})
    })
    printResult(result, json, (value) => formatAutomationRun(value))
  }
}

export const AUTOMATION_WORKFLOW_HANDLERS: Record<string, CommandHandler> = {
  'automations resume': runControlHandler('automation.runResume'),
  'automations cancel': runControlHandler('automation.runCancel'),
  'automations approve': runControlHandler('automation.runApprove')
}
