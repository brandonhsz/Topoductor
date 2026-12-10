import {
  setWebhookState,
  type HookParams
} from '../../../../../../src/webhooks/webhook-management-routes'
import { jsonEndpoint } from '../../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const PUT = jsonEndpoint<HookParams>((request, context) => setWebhookState(request, context))
