import {
  postBotMessage,
  type BotRouteParams
} from '../../../../../../src/connector/connector-source-routes'
import { jsonEndpoint } from '../../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint<BotRouteParams>((request, context) =>
  postBotMessage(request, context)
)
