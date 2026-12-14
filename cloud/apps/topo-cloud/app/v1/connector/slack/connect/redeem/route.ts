import { jsonEndpoint } from '../../../../../../src/http/json-endpoint'
import { bareNotFound, redeemSlackConnect } from '../../../../../../src/slack/slack-connect'
import { slackSignInApp } from '../../../../../../src/slack/slack-config'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const redeem = jsonEndpoint((request) => redeemSlackConnect(request))

export const POST = (request: Request) =>
  slackSignInApp() ? redeem(request, undefined) : Promise.resolve(bareNotFound())
