import { listWebhooks, mintWebhook } from '../../../../src/webhooks/webhook-management-routes'
import { jsonEndpoint } from '../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint((request) => listWebhooks(request))
export const POST = jsonEndpoint((request) => mintWebhook(request))
