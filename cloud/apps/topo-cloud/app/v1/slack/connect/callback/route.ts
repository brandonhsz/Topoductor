import { slackConnectCallback } from '../../../../../src/slack/slack-connect'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = (request: Request) => slackConnectCallback(request)
