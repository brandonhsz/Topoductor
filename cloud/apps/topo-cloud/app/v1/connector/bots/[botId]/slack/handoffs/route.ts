import { jsonEndpoint } from '../../../../../../../src/http/json-endpoint'
import {
  postSlackHandOff,
  type BotParams
} from '../../../../../../../src/slack/slack-bot-app-setup'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint<BotParams>((request, context) =>
  postSlackHandOff(request, context)
)
