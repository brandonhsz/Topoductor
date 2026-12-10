import { linearEndpoint } from '../../../../../src/linear/linear-endpoint'
import { linearState } from '../../../../../src/linear/linear-account-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = linearEndpoint((_config, request) => linearState(request))
