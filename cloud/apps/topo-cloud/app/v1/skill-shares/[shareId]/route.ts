import { resolveSkillShare, revokeShare } from '../../../../src/packages/package-shares'
import { jsonEndpoint } from '../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ shareId: string }> }

export const GET = jsonEndpoint<Params>(async (request, context) => {
  const p = await context.params
  return resolveSkillShare(p.shareId)
})
export const DELETE = jsonEndpoint<Params>(async (request, context) => {
  const p = await context.params
  return revokeShare(request, p.shareId, 'skill')
})
