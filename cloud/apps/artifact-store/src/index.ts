// Claude artifact copies (topo-copy): owner-scoped files in R2, served through short-lived signed URLs.
import { decodeSegment, isArtifactId, isSafeFilePath, isVersionId } from './artifact-paths'
import { createView, deleteArtifact, failure, inheritFiles, json, putFile, type VersionTarget } from './artifact-routes'
import { storeConfigError, type Env } from './env'
import { verifyOwner } from './jwt'
import { serveSignedContent } from './signed-content'

const ARTIFACT_ROUTE = /^\/v1\/claude-artifacts\/([^/]+)(?:\/versions\/([^/]+)(?:\/(files\/.+|inherit|view))?)?$/
const CONTENT_ROUTE = /^\/v\/([^/]+)\/(.+)$/

type ArtifactRoute = { artifactId: string; versionId: string | null; action: 'files' | 'inherit' | 'view' | null; path: string | null }

function parseArtifactRoute(pathname: string): ArtifactRoute | 'not_found' | 'invalid' {
  const match = ARTIFACT_ROUTE.exec(pathname)
  if (!match) { return 'not_found' }
  const [, rawArtifact, rawVersion, rawAction] = match
  const artifactId = decodeSegment(rawArtifact!)
  const versionId = rawVersion === undefined ? null : decodeSegment(rawVersion)
  if (!artifactId || !isArtifactId(artifactId) || (rawVersion !== undefined && (!versionId || !isVersionId(versionId)))) {
    return 'invalid'
  }
  if (!rawAction) { return { artifactId, versionId, action: null, path: null } }
  if (rawAction === 'inherit' || rawAction === 'view') { return { artifactId, versionId, action: rawAction, path: null } }
  const path = decodeSegment(rawAction.slice('files/'.length))
  if (path === null || !isSafeFilePath(path)) { return 'invalid' }
  return { artifactId, versionId, action: 'files', path }
}

function allowed(method: string, route: ArtifactRoute): boolean {
  if (route.action === null) { return method === 'DELETE' }
  if (route.action === 'files') { return method === 'PUT' }
  return method === 'POST'
}

async function handleArtifact(request: Request, env: Env, pathname: string): Promise<Response> {
  const route = parseArtifactRoute(pathname)
  if (route === 'not_found') { return failure(404, 'not_found') }
  if (route !== 'invalid' && !allowed(request.method, route)) { return failure(405, 'method_not_allowed') }
  const auth = await verifyOwner(env, request.headers.get('authorization'))
  if (!auth.ok) {
    return auth.reason === 'keys_unavailable' ? failure(503, 'keys_unavailable') : failure(401, 'unauthorized')
  }
  if (route === 'invalid') { return failure(400, 'invalid_path') }
  if (route.action === null) { return deleteArtifact(env, auth.owner, route.artifactId, route.versionId) }
  const target: VersionTarget = { owner: auth.owner, artifactId: route.artifactId, versionId: route.versionId! }
  if (route.action === 'files') { return putFile(env, request, target, route.path!) }
  if (route.action === 'inherit') { return inheritFiles(env, request, target) }
  return createView(env, request, target)
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (pathname === '/__health') { return json({ ok: true }) }
    const configError = storeConfigError(env)
    if (configError) { return failure(500, configError) }
    const content = CONTENT_ROUTE.exec(pathname)
    if (content) {
      if (request.method !== 'GET' && request.method !== 'HEAD') { return failure(405, 'method_not_allowed') }
      return serveSignedContent(env, content[1]!, decodeSegment(content[2]!))
    }
    return handleArtifact(request, env, pathname)
  }
} satisfies ExportedHandler<Env>
