import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const BRAIN_HANDLER_GROUP: HandlerGroup = {
  name: 'brain',
  keys: [
    'brain search',
    'brain read',
    'brain list',
    'brain index',
    'brain propose',
    'brain inbox',
    'brain approve',
    'brain reject',
    'brain verify',
    'brain forget'
  ],
  load: async () => (await import('./brain.js')).BRAIN_HANDLERS
}
