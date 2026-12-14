import { jsonEndpoint } from '../../../../../src/http/json-endpoint'
import { pollHost } from '../../../../../src/web-sessions/web-session-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => pollHost(request))
