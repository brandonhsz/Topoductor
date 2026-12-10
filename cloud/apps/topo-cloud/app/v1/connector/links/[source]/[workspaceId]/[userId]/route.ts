import {
  deleteLink,
  type LinkParams
} from '../../../../../../../src/connector/connector-source-routes'
import { jsonEndpoint } from '../../../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const DELETE = jsonEndpoint<LinkParams>((request, context) => deleteLink(request, context))
