import { stageBotPage } from '../../../../src/connector/connector-hosts'
import { jsonEndpoint } from '../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const PUT = jsonEndpoint((request) => stageBotPage(request))
