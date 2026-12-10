import { serveArtifact } from '../../../src/artifacts/artifact-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_request: Request, context: { params: Promise<{ slug: string }> }) {
  return serveArtifact((await context.params).slug)
}
