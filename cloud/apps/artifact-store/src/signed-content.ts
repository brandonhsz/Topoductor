import { isSafeFilePath, versionPrefix } from './artifact-paths'
import type { Env } from './env'
import { failure } from './artifact-routes'
import { verifyViewToken } from './view-token'

// Unauthenticated: the token alone grants one version, so the page's relative URLs resolve.
export async function serveSignedContent(env: Env, token: string, path: string | null): Promise<Response> {
  const grant = await verifyViewToken(env.VIEW_SIGNING_KEY, token)
  if (!grant) { return failure(403, 'invalid_view_token') }
  if (path === null || !isSafeFilePath(path)) { return failure(400, 'invalid_path') }
  const object = await env.ARTIFACTS.get(`${versionPrefix(grant.owner, grant.artifactId, grant.versionId)}${path}`)
  if (!object) { return failure(404, 'not_found') }
  return new Response(object.body, {
    headers: {
      'content-type': object.httpMetadata?.contentType || 'application/octet-stream',
      'cache-control': 'private, max-age=300',
      'x-content-type-options': 'nosniff',
      // No frame-ancestors: its `*` excludes file:, the desktop renderer's scheme, and blanks the frame.
      // The token is in the path; keep it out of Referer headers sent by the page.
      'referrer-policy': 'no-referrer'
    }
  })
}
