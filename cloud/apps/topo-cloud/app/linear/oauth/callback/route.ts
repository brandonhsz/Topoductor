import { linearCallback } from '../../../../src/linear/linear-connect-callback'
import { linearPageEndpoint } from '../../../../src/linear/linear-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Linear's redirect after a person's sign-in or the app's install. */
export const GET = linearPageEndpoint((config, request) => linearCallback(config, request))
