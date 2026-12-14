// Automation previews: a test run of an automation in its own chat that only reads, held read-only
// by Topo through the look-around policy, never by asking the model.
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'

export const AutomationPreviewSchema = lazyZodSchema(() =>
  z.object({ sessionId: z.string().min(1), automationId: z.string().min(1), at: z.number() })
)
export type AutomationPreview = z.infer<typeof AutomationPreviewSchema>

/** Kept per bot; an older preview's chat stays read-only until it falls off this list. */
export const AUTOMATION_PREVIEWS_KEPT = 50

export function withAutomationPreview<S extends { previews?: AutomationPreview[] }>(
  state: S,
  preview: AutomationPreview
): S {
  return {
    ...state,
    previews: [...(state.previews ?? []), preview].slice(-AUTOMATION_PREVIEWS_KEPT)
  }
}

/** The opening message: the automation's own prompt, framed as a dry run whose report says what it
 *  would have done. The read-only hold is what stops its effects; this only shapes the report. */
export function automationPreviewPrompt(name: string, runPrompt: string): string {
  return [
    `This is a preview run of the automation "${name}". Topo holds it read-only: you can read files and run read-only commands, but nothing you post, write, send or change will go through.`,
    'Do the reading the task needs, then reply with a short report:',
    '1. What you found.',
    '2. Exactly what you would have done: each message with its destination and full text, each file, branch, issue or pull request you would have changed, and each command that writes.',
    '3. Anything you could not check while read-only.',
    'Do not try write actions to see whether they work.',
    '',
    'The automation’s task:',
    '',
    runPrompt
  ].join('\n')
}
