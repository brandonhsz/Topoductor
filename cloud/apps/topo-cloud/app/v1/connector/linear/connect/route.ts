import { linearEndpoint } from '../../../../../src/linear/linear-endpoint'
import { startLinearConnect } from '../../../../../src/linear/linear-connect-trips'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = linearEndpoint((config, request) => startLinearConnect(config, request))
