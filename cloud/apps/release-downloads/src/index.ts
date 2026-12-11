// Release installers served at topoductor.topolabs.app/downloads; only the newest releases are kept.
import { redirectToLatest, serveCatalog, serveFile, servePage } from './download-routes'
import type { Env } from './env'
import { failure, json } from './http-responses'
import { isReleaseFileName, isReleaseVersion } from './release-catalog'
import { handlePublish, handleUpload, isUploader } from './upload-routes'

const UPLOAD_ROUTE = /^\/downloads\/_upload\/([^/]+)\/([^/]+)$/
const FILE_ROUTE = /^\/downloads\/([^/]+)\/([^/]+)$/

function decode(segment: string): string | null {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

async function handleUploader(request: Request, env: Env, pathname: string): Promise<Response> {
  if (!(await isUploader(env, request.headers.get('authorization')))) { return failure(401, 'unauthorized') }
  if (pathname === '/downloads/_publish') { return handlePublish(request, env) }
  const match = UPLOAD_ROUTE.exec(pathname)
  if (!match) { return failure(404, 'not_found') }
  const [version, name] = [decode(match[1]!), decode(match[2]!)]
  if (!version || !name || !isReleaseVersion(version) || !isReleaseFileName(name)) { return failure(400, 'invalid_path') }
  return handleUpload(request, env, `${version}/${name}`, name)
}

async function handleReader(request: Request, env: Env, pathname: string): Promise<Response> {
  if (pathname === '/' || pathname === '/downloads') {
    return new Response(null, { status: 301, headers: { location: '/downloads/' } })
  }
  if (pathname === '/downloads/') { return servePage(env) }
  if (pathname === '/downloads/index.json') { return serveCatalog(env) }
  const match = FILE_ROUTE.exec(pathname)
  if (!match) { return failure(404, 'not_found') }
  const [version, name] = [decode(match[1]!), decode(match[2]!)]
  if (!version || !name || !isReleaseFileName(name)) { return failure(404, 'not_found') }
  if (version === 'latest') { return redirectToLatest(env, name) }
  if (!isReleaseVersion(version)) { return failure(404, 'not_found') }
  return serveFile(request, env, version, name)
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (pathname === '/__health') { return json({ ok: true }) }
    if (pathname.startsWith('/downloads/_')) { return handleUploader(request, env, pathname) }
    if (request.method !== 'GET' && request.method !== 'HEAD') { return failure(405, 'method_not_allowed') }
    return handleReader(request, env, pathname)
  }
} satisfies ExportedHandler<Env>
