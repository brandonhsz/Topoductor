import { linearEndpoint } from '../../../../../../../src/linear/linear-endpoint'
import {
  putLinearDefaultBot,
  type WorkspaceParams
} from '../../../../../../../src/linear/linear-account-routes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const PUT = linearEndpoint<WorkspaceParams>((_config, request, context) =>
  putLinearDefaultBot(request, context)
)
