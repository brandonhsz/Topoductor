import { jsonEndpoint } from '../../../../src/http/json-endpoint'
import { beatBotTurns } from '../../../../src/bot-turns/bot-turn-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => beatBotTurns(request))
