import { finalizeUpload } from '../../../../../../src/packages/package-uploads'
import { jsonEndpoint } from '../../../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ uploadId: string }> }

export const POST = jsonEndpoint<Params>(async (request, context) => {
  const p = await context.params
  return finalizeUpload(request, p.uploadId)
})
