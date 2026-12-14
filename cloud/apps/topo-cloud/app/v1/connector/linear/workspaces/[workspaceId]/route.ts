import { linearEndpoint } from '../../../../../../src/linear/linear-endpoint'
import {
  unlinkLinearWorkspace,
  type WorkspaceParams
} from '../../../../../../src/linear/linear-account-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const DELETE = linearEndpoint<WorkspaceParams>((_config, request, context) =>
  unlinkLinearWorkspace(request, context)
)
