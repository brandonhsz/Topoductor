import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { requiredString } from '../rpc-param-primitives'
import { AutomationRunRef } from './automation-selector-params'

export const AutomationRunApprove = lazyZodSchema(() =>
  AutomationRunRef.extend({
    choice: requiredString('Missing choice')
  })
)
