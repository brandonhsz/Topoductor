import { jsonEndpoint } from '../../../../../src/http/json-endpoint'
import { parseSessionId, stopWebSession } from '../../../../../src/web-sessions/web-session-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type SessionParams = { params: Promise<{ sessionId: string }> }

export const POST = jsonEndpoint<SessionParams>(async (request, context) =>
  stopWebSession(request, parseSessionId((await context.params).sessionId))
)
