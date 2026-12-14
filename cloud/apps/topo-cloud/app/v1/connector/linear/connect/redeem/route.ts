import { linearEndpoint } from '../../../../../../src/linear/linear-endpoint'
import { redeemLinearConnect } from '../../../../../../src/linear/linear-connect-trips'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = linearEndpoint((config, request) => redeemLinearConnect(config, request))
