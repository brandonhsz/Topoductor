import { receiveHookCall } from '../../../../src/webhooks/webhook-call-receiver'
import { jsonEndpoint } from '../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

/** A caller's webhook call with its key in the path, for senders that can't set a header. */
export const POST = jsonEndpoint<{ params: Promise<{ hookId: string; key: string }> }>(
  async (request, { params }) => {
    const { hookId, key } = await params
    return receiveHookCall(request, hookId, key)
  }
)
