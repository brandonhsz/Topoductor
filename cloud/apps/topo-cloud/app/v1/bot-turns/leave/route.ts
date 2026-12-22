import { jsonEndpoint } from '../../../../src/http/json-endpoint'
import { endBotTurn } from '../../../../src/bot-turns/bot-turn-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => endBotTurn(request))
