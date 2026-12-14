import { jsonEndpoint } from '../../../src/http/json-endpoint'
import { jsonWebKeySet } from '../../../src/oidc/oidc-issuer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint(async () => jsonWebKeySet())
