import { jsonEndpoint } from '../../../../../../../src/http/json-endpoint'
import { slackMembers } from '../../../../../../../src/slack/slack-bot-app-routes'
import type { BotParams } from '../../../../../../../src/slack/slack-bot-app-setup'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint<BotParams>((request, context) => slackMembers(request, context))
