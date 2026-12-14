import type {
  Automation,
  AutomationCreateInput,
  AutomationUpdateInput
} from '../../../../shared/automations/automation-definition'
import type { AutomationDraft } from './authoring/AutomationEditorDialog'
import {
  automationCopyLaunchSetup,
  type automationDraftLaunchSetup
} from './authoring/automation-launch-surface'

export type AutomationSaveResolvedFields = Pick<
  AutomationCreateInput,
  | 'precheck'
  | 'runContext'
  | 'setupDecision'
  | 'setupTrustHash'
  | 'timezone'
  | 'rrule'
  | 'missedRunGraceMinutes'
> & {
  launchSetup: ReturnType<typeof automationDraftLaunchSetup>
  now: number
}

/** The full record a save creates: a new automation from the draft, or a host move that copies the current one plus edits. */
export function automationSaveCreateInput(
  current: Automation | null,
  draft: AutomationDraft,
  updates: AutomationUpdateInput,
  resolved: AutomationSaveResolvedFields
): AutomationCreateInput {
  return automationCopyLaunchSetup(current, updates, {
    name: current ? current.name : draft.name,
    prompt: current ? current.prompt : draft.prompt,
    precheck: current ? current.precheck : resolved.precheck,
    agentId: current ? current.agentId : draft.agentId,
    ...resolved.launchSetup,
    runContext: current ? current.runContext : resolved.runContext,
    projectId: current ? current.projectId : draft.projectId,
    workspaceMode: current ? current.workspaceMode : draft.workspaceMode,
    workspaceId: current ? current.workspaceId : draft.workspaceId,
    baseBranch: current ? current.baseBranch : draft.baseBranch.trim() || null,
    setupDecision: current ? current.setupDecision : resolved.setupDecision,
    setupTrustHash: 'setupDecision' in updates ? resolved.setupTrustHash : current?.setupTrustHash,
    reuseSession: current
      ? current.reuseSession
      : draft.workspaceMode === 'existing' && draft.reuseSession,
    timezone: resolved.timezone,
    rrule: current ? current.rrule : resolved.rrule,
    dtstart: current ? current.dtstart : (updates.dtstart ?? resolved.now),
    missedRunGraceMinutes: current ? current.missedRunGraceMinutes : resolved.missedRunGraceMinutes,
    ...(current?.steps?.length ? { steps: current.steps } : {}),
    ...updates
  })
}
