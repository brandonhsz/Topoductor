import { jsonEndpoint } from '../../../../src/http/json-endpoint'
import { mintOidcToken } from '../../../../src/oidc/oidc-issuer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = jsonEndpoint((request) => mintOidcToken(request))
