import { jsonEndpoint } from '../../../../../src/http/json-endpoint'
import { openSharedSession } from '../../../../../src/web-sessions/web-session-share'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => openSharedSession(request))
