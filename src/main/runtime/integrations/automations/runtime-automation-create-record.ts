import type { RuntimeStore } from '../../construction/runtime-store-contract'
import type { RuntimeAutomationCreateInput } from './runtime-automation-run-context'
import type { RuntimeAutomationTarget } from './runtime-automation-target'

type AutomationCreateRecord = Parameters<NonNullable<RuntimeStore['createAutomation']>>[0]

/** The stored definition a create writes, once its target and bot fields are settled. */
export function runtimeAutomationCreateRecord(
  input: RuntimeAutomationCreateInput,
  target: RuntimeAutomationTarget,
  owned: {
    agentId: AutomationCreateRecord['agentId']
    bot?: AutomationCreateRecord['bot'] | null
    on?: AutomationCreateRecord['on'] | null
  }
): AutomationCreateRecord {
  return {
    creationKey: input.creationKey,
    name: input.name,
    prompt: input.prompt,
    precheck: input.precheck,
    agentId: owned.agentId,
    extraAgentArgs: input.extraAgentArgs,
    launchSetupPatch: input.launchSetupPatch,
    runContext: input.runContext,
    sourceContext: input.sourceContext,
    ...(owned.bot ? { bot: owned.bot } : {}),
    ...(owned.on ? { on: owned.on } : {}),
    ...(input.once ? { once: input.once } : {}),
    projectId: target.projectId,
    workspaceMode: target.workspaceMode,
    workspaceId: target.workspaceId,
    baseBranch: input.baseBranch,
    setupDecision: input.setupDecision,
    setupTrustHash: input.setupTrustHash,
    reuseSession: input.reuseSession,
    timezone: input.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    timezoneExplicit: input.timezoneExplicit,
    rrule: input.rrule,
    dtstart: input.dtstart,
    enabled: input.enabled,
    missedRunGraceMinutes: input.missedRunGraceMinutes,
    inputWaitTimeoutMinutes: input.inputWaitTimeoutMinutes,
    steps: input.steps,
    createdBy: input.createdBy
  }
}
