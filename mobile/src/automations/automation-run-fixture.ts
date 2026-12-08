import { runSchema } from './automation-reply-schema'

/** A finished scheduled run as a host reports it; tests spread overrides onto it. */
export function savedRun(id = 'run-old') {
  return runSchema.parse({
    id,
    automationId: 'automation-1',
    title: 'Review changes',
    status: 'completed',
    trigger: 'schedule',
    scheduledFor: 1700000000000,
    createdAt: 1700000000000,
    startedAt: 1700000000001,
    dispatchedAt: 1700000000002,
    workspaceId: null,
    workspaceDisplayName: 'Removed workspace',
    terminalPaneKey: null,
    terminalPtyId: null,
    error: null,
    precheckResult: null,
    usage: null,
    outputSnapshot: { content: `Output for ${id}`, capturedAt: 1700000000003, truncated: false }
  })
}
