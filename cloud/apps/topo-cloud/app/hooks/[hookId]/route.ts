import { receiveHookCall } from '../../../src/webhooks/webhook-call-receiver'
import { jsonEndpoint } from '../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// A sender retries on a slow answer, so this answers as soon as the call is queued.
export const maxDuration = 30

/** A caller's webhook call, its key as `Authorization: Bearer topowh_...`. */
export const POST = jsonEndpoint<{ params: Promise<{ hookId: string }> }>(
  async (request, { params }) => receiveHookCall(request, (await params).hookId, null)
)
