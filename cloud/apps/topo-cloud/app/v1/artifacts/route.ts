import { createArtifact, listArtifacts } from '../../../src/artifacts/artifact-store'
import { jsonEndpoint } from '../../../src/http/json-endpoint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = jsonEndpoint((request) => listArtifacts(request))
export const POST = jsonEndpoint((request) => createArtifact(request))
