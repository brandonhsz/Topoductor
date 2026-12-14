import {
  readCallEnvelope,
  type CallParams
} from '../../../../../../src/webhooks/webhook-call-routes'
import { jsonEndpoint } from '../../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint<CallParams>(readCallEnvelope)
