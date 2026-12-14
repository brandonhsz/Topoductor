import { deleteArtifact, updateArtifact } from '../../../../src/artifacts/artifact-store'
import { jsonEndpoint } from '../../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type SlugParams = { params: Promise<{ slug: string }> }

export const PUT = jsonEndpoint<SlugParams>(async (request, context) =>
  updateArtifact(request, (await context.params).slug)
)
export const DELETE = jsonEndpoint<SlugParams>(async (request, context) =>
  deleteArtifact(request, (await context.params).slug)
)
