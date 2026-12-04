import * as z from 'zod'
import { requiredString } from './rpc-param-primitives'
import { ExpectedOwner } from './automation-params'

export const AutomationRunRef = z.object({
  automationId: requiredString('Missing automation id'),
  runId: requiredString('Missing run id'),
  expectedOwner: ExpectedOwner
})

export const AutomationRunApprove = AutomationRunRef.extend({
  choice: requiredString('Missing choice')
})
