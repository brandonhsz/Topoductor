import { startCall, type CallParams } from '../../../../../../src/webhooks/webhook-call-routes'
import { jsonEndpoint } from '../../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint<CallParams>((request, context) => startCall(request, context))
