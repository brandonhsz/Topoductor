import { jsonEndpoint } from '../../../../../src/http/json-endpoint'
import { saveSlackGrant } from '../../../../../src/slack/slack-grants'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => saveSlackGrant(request))
