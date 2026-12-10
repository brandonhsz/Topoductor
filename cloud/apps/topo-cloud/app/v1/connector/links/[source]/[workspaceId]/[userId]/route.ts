import { deleteConnectorLink } from '../../../../../../../src/connector/connector-source-routes'
import { jsonEndpoint } from '../../../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ source: string; workspaceId: string; userId: string }> }

export const DELETE = jsonEndpoint<Params>(async (request, { params }) =>
  deleteConnectorLink(request, await params)
)
