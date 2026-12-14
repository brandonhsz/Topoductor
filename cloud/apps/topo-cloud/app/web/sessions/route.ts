import { jsonEndpoint } from '../../../src/http/json-endpoint'
import { listWebSessions, startWebSession } from '../../../src/web-sessions/web-session-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint((request) => listWebSessions(request))
export const POST = jsonEndpoint((request) => startWebSession(request))
