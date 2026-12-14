import { deletePackage, getPackage } from '../../../../src/packages/package-store'
import { jsonEndpoint } from '../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ packageId: string }> }

export const GET = jsonEndpoint<Params>(async (request, context) => {
  const p = await context.params
  return getPackage(request, p.packageId)
})
export const DELETE = jsonEndpoint<Params>(async (request, context) => {
  const p = await context.params
  return deletePackage(request, p.packageId)
})
