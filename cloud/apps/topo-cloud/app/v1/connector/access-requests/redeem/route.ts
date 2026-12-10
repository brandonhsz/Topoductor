import { redeemAccessRequest } from '../../../../../src/connector/connector-source-routes'
import { jsonEndpoint } from '../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => redeemAccessRequest(request))
