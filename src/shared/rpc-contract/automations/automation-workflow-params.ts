import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { parseAutomationSteps } from '../../automations/workflow/automation-workflow-steps'

// The store re-validates with the automation's agent; an empty list clears the workflow.
export const AutomationSteps = lazyZodSchema(() =>
  z
    .unknown()
    .transform((value, ctx) => {
      if (value === undefined) {
        return undefined
      }
      try {
        return parseAutomationSteps(value, null)
      } catch (error) {
        ctx.addIssue({
          code: 'custom',
          message: error instanceof Error ? error.message : 'Invalid steps'
        })
        return z.NEVER
      }
    })
    .optional()
)
