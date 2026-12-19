import { jsonEndpoint } from '../../../../src/http/json-endpoint'
import { listBrowserWebPush, saveBrowserWebPush } from '../../../../src/web-push/web-push-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint((request) => listBrowserWebPush(request))
export const POST = jsonEndpoint((request) => saveBrowserWebPush(request))
