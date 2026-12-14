import { jsonEndpoint } from '../../../../src/http/json-endpoint'
import { relayJsonWebKeySet } from '../../../../src/relay/relay-tokens'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint(async () => relayJsonWebKeySet())
