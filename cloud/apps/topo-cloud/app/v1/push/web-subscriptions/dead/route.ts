import { jsonEndpoint } from '../../../../../src/http/json-endpoint'
import { retireHostWebPush } from '../../../../../src/web-push/web-push-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => retireHostWebPush(request))
