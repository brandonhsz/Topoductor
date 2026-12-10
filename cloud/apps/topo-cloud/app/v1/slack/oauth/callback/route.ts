import { slackInstallCallback } from '../../../../../src/slack/slack-app-install'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = (request: Request) => slackInstallCallback(request)
