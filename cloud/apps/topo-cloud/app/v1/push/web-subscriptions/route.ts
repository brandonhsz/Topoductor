import { jsonEndpoint } from '../../../../src/http/json-endpoint'
import { listHostWebPush } from '../../../../src/web-push/web-push-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint((request) => listHostWebPush(request))
