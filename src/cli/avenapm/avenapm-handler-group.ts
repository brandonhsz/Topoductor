import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const AVENAPM_HANDLER_GROUP: HandlerGroup = {
  name: 'avenapm',
  keys: ['avenapm queue'],
  load: async () => (await import('./avenapm.js')).AVENAPM_HANDLERS
}
