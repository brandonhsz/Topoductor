import { mintConnectorToken } from '../../../../../src/connector/connector-tokens'
import { jsonEndpoint } from '../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => mintConnectorToken(request))
