import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const CLOUD_ACCOUNT_HANDLER_GROUP: HandlerGroup = {
  name: 'cloud-account',
  keys: ['cloud-account'],
  load: async () => (await import('./cloud-accounts.js')).CLOUD_ACCOUNT_HANDLERS
}
