import { jsonEndpoint } from '../../../../../src/http/json-endpoint'
import { parseCommandId, readWebSessionCommand } from '../../../../../src/web-sessions/web-session-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type CommandParams = { params: Promise<{ commandId: string }> }

export const GET = jsonEndpoint<CommandParams>(async (request, context) =>
  readWebSessionCommand(request, parseCommandId((await context.params).commandId))
)
