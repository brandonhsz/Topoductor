import { findPackageByName } from '../../../../../src/packages/package-store'
import { jsonEndpoint } from '../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ name: string }> }

export const GET = jsonEndpoint<Params>(async (request, context) => {
  const p = await context.params
  return findPackageByName(request, p.name, 'skill')
})
