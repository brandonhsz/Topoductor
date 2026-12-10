import {
  readWebhook,
  removeWebhook,
  type HookParams
} from '../../../../../src/webhooks/webhook-management-routes'
import { jsonEndpoint } from '../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint<HookParams>((request, context) => readWebhook(request, context))
export const DELETE = jsonEndpoint<HookParams>((request, context) =>
  removeWebhook(request, context)
)
