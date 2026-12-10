import { startLinearInstall } from '../../../src/linear/linear-connect-trips'
import { linearPageEndpoint } from '../../../src/linear/linear-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The link a Linear workspace admin follows to install Topo (the state route's installUrl). */
export const GET = linearPageEndpoint((config, request) => startLinearInstall(config, request))
