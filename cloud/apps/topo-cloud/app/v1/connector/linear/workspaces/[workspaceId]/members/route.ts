import { linearEndpoint } from '../../../../../../../src/linear/linear-endpoint'
import { linearMembers, type WorkspaceParams } from '../../../../../../../src/linear/linear-account-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = linearEndpoint<WorkspaceParams>((config, request, context) =>
  linearMembers(config, request, context)
)
