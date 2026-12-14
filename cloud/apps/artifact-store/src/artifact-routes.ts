import { z } from 'zod'
import { MAX_VERSION_BYTES, VERSION_ID, artifactPrefix, isSafeFilePath, versionPrefix } from './artifact-paths'
import { deletePrefix, listAll, readLimited } from './bucket-listing'
import type { Env } from './env'
import { signViewToken } from './view-token'

export type VersionTarget = { owner: string; artifactId: string; versionId: string }

const InheritSchema = z.object({ fromVersionId: z.string().regex(VERSION_ID) })
const ViewSchema = z.object({ entryPath: z.string().refine(isSafeFilePath) })

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status })
}

export function failure(status: number, error: string): Response {
  return json({ error }, status)
}

async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T | null> {
  try {
    const parsed = schema.safeParse(await request.json())
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export async function putFile(env: Env, request: Request, target: VersionTarget, path: string): Promise<Response> {
  const prefix = versionPrefix(target.owner, target.artifactId, target.versionId)
  const key = `${prefix}${path}`
  const others = (await listAll(env.ARTIFACTS, prefix)).filter((object) => object.key !== key)
  const remaining = MAX_VERSION_BYTES - others.reduce((sum, object) => sum + object.size, 0)
  const declared = Number(request.headers.get('content-length') ?? Number.NaN)
  if (Number.isFinite(declared) && declared > remaining) { return failure(413, 'version_too_large') }
  const bytes = await readLimited(request.body, Math.max(remaining, 0))
  if (!bytes) { return failure(413, 'version_too_large') }
  const contentType = request.headers.get('content-type') || 'application/octet-stream'
  await env.ARTIFACTS.put(key, bytes, { httpMetadata: { contentType } })
  return json({ path, byteSize: bytes.byteLength }, 201)
}

// A republish that sends only some files keeps the rest from the version it replaces.
export async function inheritFiles(env: Env, request: Request, target: VersionTarget): Promise<Response> {
  const body = await readJson(request, InheritSchema)
  if (!body) { return failure(400, 'invalid_body') }
  const fromPrefix = versionPrefix(target.owner, target.artifactId, body.fromVersionId)
  const toPrefix = versionPrefix(target.owner, target.artifactId, target.versionId)
  const existing = await listAll(env.ARTIFACTS, toPrefix)
  const present = new Set(existing.map((object) => object.key.slice(toPrefix.length)))
  const missing = (await listAll(env.ARTIFACTS, fromPrefix))
    .map((object) => ({ ...object, path: object.key.slice(fromPrefix.length) }))
    .filter((object) => !present.has(object.path))
  const total = [...existing, ...missing].reduce((sum, object) => sum + object.size, 0)
  if (total > MAX_VERSION_BYTES) { return failure(413, 'version_too_large') }
  const copied: string[] = []
  for (const object of missing) {
    const source = await env.ARTIFACTS.get(object.key)
    if (!source) { continue }
    await env.ARTIFACTS.put(`${toPrefix}${object.path}`, await source.arrayBuffer(), { httpMetadata: source.httpMetadata })
    copied.push(object.path)
  }
  return json({ copied })
}

export async function createView(env: Env, request: Request, target: VersionTarget): Promise<Response> {
  const body = await readJson(request, ViewSchema)
  if (!body) { return failure(400, 'invalid_body') }
  const key = `${versionPrefix(target.owner, target.artifactId, target.versionId)}${body.entryPath}`
  if (!(await env.ARTIFACTS.head(key))) { return failure(404, 'entry_not_found') }
  const { token, expiresAt } = await signViewToken(env.VIEW_SIGNING_KEY, target)
  const entry = body.entryPath.split('/').map(encodeURIComponent).join('/')
  return json({ contentUrl: `${new URL(request.url).origin}/v/${token}/${entry}`, expiresAt: new Date(expiresAt).toISOString() })
}

export async function deleteArtifact(env: Env, owner: string, artifactId: string, versionId: string | null): Promise<Response> {
  const prefix = versionId ? versionPrefix(owner, artifactId, versionId) : artifactPrefix(owner, artifactId)
  await deletePrefix(env.ARTIFACTS, prefix)
  return new Response(null, { status: 204 })
}
