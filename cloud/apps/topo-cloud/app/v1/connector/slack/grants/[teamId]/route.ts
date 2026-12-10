import { jsonEndpoint } from '../../../../../../src/http/json-endpoint'
import { forgetSlackGrant } from '../../../../../../src/slack/slack-grants'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const DELETE = jsonEndpoint<{ params: Promise<{ teamId: string }> }>((request, context) =>
  forgetSlackGrant(request, context)
)
