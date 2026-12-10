import { jsonEndpoint } from '../../../../../src/http/json-endpoint'
import { openWebSession, parseSessionId } from '../../../../../src/web-sessions/web-session-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type SessionParams = { params: Promise<{ sessionId: string }> }

export const POST = jsonEndpoint<SessionParams>(async (request, context) =>
  openWebSession(request, parseSessionId((await context.params).sessionId))
)
