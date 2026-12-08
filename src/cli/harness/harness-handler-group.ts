import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const HARNESS_HANDLER_GROUP: HandlerGroup = {
  name: 'harness',
  keys: [
    'harness status',
    'harness complete',
    'harness start',
    'harness wait',
    'harness answer',
    'harness guard',
    'harness capture',
    'harness flow list',
    'harness flow show',
    'harness flow save'
  ],
  load: async () => {
    const [{ HARNESS_HANDLERS }, { HARNESS_FLOW_HANDLERS }] = await Promise.all([
      import('./harness.js'),
      import('./harness-flows.js')
    ])
    return { ...HARNESS_HANDLERS, ...HARNESS_FLOW_HANDLERS }
  }
}
