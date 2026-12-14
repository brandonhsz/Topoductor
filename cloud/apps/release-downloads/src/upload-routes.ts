// Release jobs upload through R2 multipart (Workers cap request bodies near 100 MB; installers are larger).
import { keptReleaseCount, type Env } from './env'
import { failure, json } from './http-responses'
import { publishCatalog } from './release-catalog'

const CONTENT_TYPES: Record<string, string> = {
  dmg: 'application/x-apple-diskimage',
  exe: 'application/vnd.microsoft.portable-executable',
  zip: 'application/zip',
  yml: 'text/yaml; charset=utf-8',
  json: 'application/json'
}

async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
}

export async function isUploader(env: Env, authorization: string | null): Promise<boolean> {
  if (!env.UPLOAD_TOKEN || !authorization?.startsWith('Bearer ')) { return false }
  const [given, expected] = await Promise.all([sha256(authorization.slice('Bearer '.length)), sha256(env.UPLOAD_TOKEN)])
  let diff = 0
  for (let index = 0; index < expected.length; index += 1) { diff |= given[index]! ^ expected[index]! }
  return diff === 0
}

function contentTypeFor(name: string): string {
  return CONTENT_TYPES[name.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream'
}

type UploadedParts = { parts?: unknown }

function parseParts(body: UploadedParts): R2UploadedPart[] | null {
  if (!Array.isArray(body.parts) || body.parts.length === 0) { return null }
  const parts = body.parts.filter(
    (part): part is R2UploadedPart =>
      Number.isInteger(part?.partNumber) && part.partNumber > 0 && typeof part?.etag === 'string'
  )
  return parts.length === body.parts.length ? parts : null
}

export async function handleUpload(request: Request, env: Env, key: string, name: string): Promise<Response> {
  const params = new URL(request.url).searchParams
  const uploadId = params.get('uploadId')
  if (!uploadId) {
    if (request.method !== 'POST') { return failure(405, 'method_not_allowed') }
    const upload = await env.DOWNLOADS.createMultipartUpload(key, {
      httpMetadata: { contentType: contentTypeFor(name) }
    })
    return json({ uploadId: upload.uploadId }, 201)
  }
  const upload = env.DOWNLOADS.resumeMultipartUpload(key, uploadId)
  if (request.method === 'PUT') {
    const partNumber = Number(params.get('partNumber'))
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000 || !request.body) {
      return failure(400, 'invalid_part')
    }
    const part = await upload.uploadPart(partNumber, request.body)
    return json({ partNumber: part.partNumber, etag: part.etag })
  }
  if (request.method === 'POST') {
    const parts = parseParts((await request.json().catch(() => ({}))) as UploadedParts)
    if (!parts) { return failure(400, 'invalid_parts') }
    const object = await upload.complete(parts)
    return json({ key: object.key, size: object.size })
  }
  if (request.method === 'DELETE') {
    await upload.abort()
    return new Response(null, { status: 204 })
  }
  return failure(405, 'method_not_allowed')
}

export async function handlePublish(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') { return failure(405, 'method_not_allowed') }
  const { catalog, removed } = await publishCatalog(env.DOWNLOADS, keptReleaseCount(env))
  return json({ releases: catalog.releases.map((release) => release.version), removed })
}
