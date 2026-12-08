import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { requiredString } from '../rpc-param-primitives'
import { AutomationRunCancel } from './automation-selector-params'

export const AutomationRunApprove = lazyZodSchema(() =>
  AutomationRunCancel.extend({
    choice: requiredString('Missing choice')
  })
)
