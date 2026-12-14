import {
  revealWebhookKey,
  type HookParams
} from '../../../../../../src/webhooks/webhook-key-routes'
import { jsonEndpoint } from '../../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint<HookParams>((request, context) =>
  revealWebhookKey(request, context)
)
