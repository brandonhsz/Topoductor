import {
  setWebhookSecret,
  type HookParams
} from '../../../../../../src/webhooks/webhook-key-routes'
import { jsonEndpoint } from '../../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const PUT = jsonEndpoint<HookParams>((request, context) =>
  setWebhookSecret(request, context)
)
