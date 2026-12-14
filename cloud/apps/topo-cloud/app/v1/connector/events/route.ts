import { postEvents } from '../../../../src/connector/connector-acks-events'
import { jsonEndpoint } from '../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => postEvents(request))
