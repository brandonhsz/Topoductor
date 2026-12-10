import { jsonEndpoint } from '../../../../../../src/http/json-endpoint'
import { readBotSlack, removeBotSlack } from '../../../../../../src/slack/slack-bot-app-routes'
import type { BotParams } from '../../../../../../src/slack/slack-bot-app-setup'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint<BotParams>((request, context) => readBotSlack(request, context))
export const DELETE = jsonEndpoint<BotParams>((request, context) =>
  removeBotSlack(request, context)
)
