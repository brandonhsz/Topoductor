import { jsonEndpoint } from '../../../../../src/http/json-endpoint'
import { mintRelayToken } from '../../../../../src/relay/relay-tokens'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => mintRelayToken(request))
