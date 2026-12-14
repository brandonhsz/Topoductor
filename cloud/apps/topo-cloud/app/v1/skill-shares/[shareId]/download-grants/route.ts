import { grantSkillShare } from '../../../../../src/packages/package-shares'
import { jsonEndpoint } from '../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ shareId: string }> }

export const POST = jsonEndpoint<Params>(async (request, context) => {
  const p = await context.params
  return grantSkillShare(request, p.shareId)
})
