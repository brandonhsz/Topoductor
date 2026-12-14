import { exchangeSessionCode } from '../../../../../src/auth/desktop-auth-routes'
import { jsonEndpoint } from '../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint(exchangeSessionCode)
