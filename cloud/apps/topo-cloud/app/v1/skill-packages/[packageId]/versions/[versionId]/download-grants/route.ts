import { grantOwnedVersion } from '../../../../../../../src/packages/package-store'
import { jsonEndpoint } from '../../../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ packageId: string; versionId: string }> }

export const POST = jsonEndpoint<Params>(async (request, context) => {
  const p = await context.params
  return grantOwnedVersion(request, p.packageId, p.versionId)
})
