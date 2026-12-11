import { renderDownloadPage } from './download-page'
import type { Env } from './env'
import { failure, json } from './http-responses'
import { newestReleaseWith, readCatalog } from './release-catalog'

const IMMUTABLE = 'public, max-age=31536000, immutable'
const SHORT = 'public, max-age=60'

export async function servePage(env: Env): Promise<Response> {
  const html = renderDownloadPage(await readCatalog(env.DOWNLOADS))
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': SHORT } })
}

export async function serveCatalog(env: Env): Promise<Response> {
  const response = json(await readCatalog(env.DOWNLOADS))
  response.headers.set('cache-control', SHORT)
  response.headers.set('access-control-allow-origin', '*')
  return response
}

export async function redirectToLatest(env: Env, name: string): Promise<Response> {
  const release = newestReleaseWith(await readCatalog(env.DOWNLOADS), name)
  if (!release) { return failure(404, 'not_found') }
  return new Response(null, {
    status: 302,
    headers: { location: `/downloads/${release.version}/${encodeURIComponent(name)}`, 'cache-control': SHORT }
  })
}

function contentRange(range: R2Range, size: number): { start: number; end: number } {
  if ('suffix' in range) { return { start: Math.max(0, size - range.suffix), end: size - 1 } }
  const start = range.offset ?? 0
  return { start, end: range.length === undefined ? size - 1 : start + range.length - 1 }
}

function fileHeaders(object: R2Object, name: string): Headers {
  const headers = new Headers()
  object.writeHttpMetadata(headers)
  headers.set('etag', object.httpEtag)
  headers.set('accept-ranges', 'bytes')
  headers.set('cache-control', IMMUTABLE)
  headers.set('content-disposition', `attachment; filename="${name}"`)
  return headers
}

export async function serveFile(request: Request, env: Env, version: string, name: string): Promise<Response> {
  const key = `${version}/${name}`
  if (request.method === 'HEAD') {
    const object = await env.DOWNLOADS.head(key)
    if (!object) { return failure(404, 'not_found') }
    const headers = fileHeaders(object, name)
    headers.set('content-length', String(object.size))
    return new Response(null, { headers })
  }
  const object = await env.DOWNLOADS.get(key, { range: request.headers, onlyIf: request.headers })
  if (!object) { return failure(404, 'not_found') }
  const headers = fileHeaders(object, name)
  if (!('body' in object)) { return new Response(null, { status: 304, headers }) }
  if (request.headers.has('range') && object.range) {
    const { start, end } = contentRange(object.range, object.size)
    headers.set('content-range', `bytes ${start}-${end}/${object.size}`)
    headers.set('content-length', String(end - start + 1))
    return new Response(object.body, { status: 206, headers })
  }
  headers.set('content-length', String(object.size))
  return new Response(object.body, { headers })
}
