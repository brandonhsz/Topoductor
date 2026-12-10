import {
  sendSampleCall,
  type HookParams
} from '../../../../../../src/webhooks/webhook-management-routes'
import { jsonEndpoint } from '../../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint<HookParams>((request, context) => sendSampleCall(request, context))
