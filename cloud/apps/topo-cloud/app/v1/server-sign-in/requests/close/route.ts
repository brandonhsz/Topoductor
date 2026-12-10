import { jsonEndpoint } from '../../../../../src/http/json-endpoint'
import { closeServerSignInRequest } from '../../../../../src/server-sign-in/server-sign-in-requests'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint(closeServerSignInRequest)
