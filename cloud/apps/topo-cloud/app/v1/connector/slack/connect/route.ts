import { jsonEndpoint } from '../../../../../src/http/json-endpoint'
import { bareNotFound, startSlackConnect } from '../../../../../src/slack/slack-connect'
import { slackSignInApp } from '../../../../../src/slack/slack-config'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const start = jsonEndpoint((request) => startSlackConnect(request))

export const POST = (request: Request) =>
  slackSignInApp() ? start(request, undefined) : Promise.resolve(bareNotFound())
