import { jsonEndpoint } from '../../../../../../../src/http/json-endpoint'
import { postSlackApp, type BotParams } from '../../../../../../../src/slack/slack-bot-app-setup'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export const POST = jsonEndpoint<BotParams>((request, context) => postSlackApp(request, context))
