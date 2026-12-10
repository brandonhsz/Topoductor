import { jsonEndpoint } from '../../../../src/http/json-endpoint'
import { openIdConfiguration } from '../../../../src/oidc/oidc-issuer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint(async (request) => openIdConfiguration(request))
