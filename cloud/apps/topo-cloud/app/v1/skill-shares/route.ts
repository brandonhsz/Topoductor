import { listOwnedShares } from '../../../src/packages/package-shares'
import { jsonEndpoint } from '../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint((request) => listOwnedShares(request, 'skill'))
