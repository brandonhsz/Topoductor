import { jsonEndpoint } from '../../../../../src/http/json-endpoint'
import { postHostResults } from '../../../../../src/web-sessions/web-session-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => postHostResults(request))
