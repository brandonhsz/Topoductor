// /v1/artifacts: the desktop's `topo artifacts share|update|list|delete`. Each artifact is one
// HTML or Markdown file served at /a/<slug>; its edit token is shown once and stored hashed.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { Row } from '@libsql/client'
import { marked } from 'marked'
import { z } from 'zod'
import { requireDesktopCaller, type DesktopCaller } from '../auth/access-token-auth'
import { hashToken, newOpaqueToken } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, noContent, readJsonBody } from '../http/json-endpoint'
import { publicOrigin } from '../http/public-origin'

// Why 4 MB: Vercel refuses request bodies over 4.5 MB before the route runs.
export const ARTIFACT_MAX_CONTENT_BYTES = 4 * 1024 * 1024
const MAX_REQUEST_BYTES = ARTIFACT_MAX_CONTENT_BYTES + 64 * 1024
const ARTIFACT_TTL_MS = 90 * 24 * 60 * 60 * 1000
const REPLAY_TTL_MS = 24 * 60 * 60 * 1000
const PAGE_SIZE = 50
const SLUG_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

const WriteSchema = z.object({
  content: z.string(),
  contentType: z.enum(['text/html', 'text/markdown']),
  fileName: z.string().min(1).max(255),
  title: z.string().max(300).optional()
})

type Write = z.infer<typeof WriteSchema>

function notFound(): HttpError {
  return new HttpError(404, 'artifact_not_found', { code: 'artifact_not_found' })
}

function refuse(status: number, code: string): HttpError {
  return new HttpError(status, code, { code })
}

async function readWrite(request: Request): Promise<Write> {
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > MAX_REQUEST_BYTES) {
    throw refuse(413, 'artifact_too_large')
  }
  const write = await readJsonBody(request, WriteSchema, MAX_REQUEST_BYTES).catch((error) => {
    throw error instanceof HttpError && error.status === 413
      ? refuse(413, 'artifact_too_large')
      : refuse(400, 'invalid_request')
  })
  if (Buffer.byteLength(write.content) > ARTIFACT_MAX_CONTENT_BYTES) {
    throw refuse(413, 'artifact_too_large')
  }
  return write
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

export function renderArtifactHtml(write: Write): string {
  if (write.contentType === 'text/html') {
    return write.content
  }
  const body = marked.parse(write.content, { async: false, gfm: true })
  const title = escapeHtml(write.title ?? write.fileName)
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
:root{color-scheme:light dark}
body{font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:820px;margin:0 auto;padding:32px 16px}
pre{overflow:auto;padding:12px;border-radius:6px;background:rgba(127,127,127,.12)}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em}
table{border-collapse:collapse}td,th{border:1px solid rgba(127,127,127,.4);padding:4px 8px}
img{max-width:100%}
</style></head><body>
${body}
</body></html>`
}

function iso(ms: unknown): string {
  return new Date(Number(ms)).toISOString()
}

function listItem(row: Row, origin: string) {
  const slug = String(row.slug)
  return {
    artifact: {
      version: 1 as const,
      slug,
      title: row.title === null ? null : String(row.title),
      originalFileName: row.original_file_name === null ? null : String(row.original_file_name),
      sourceContentType: String(row.source_content_type),
      renderedContentType: 'text/html' as const,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
      expiresAt: iso(row.expires_at),
      byteSize: Number(row.byte_size),
      deletedAt: row.deleted_at === null ? null : iso(row.deleted_at)
    },
    shareUrl: `${origin}/a/${slug}`
  }
}

async function liveArtifact(slug: string, now: number): Promise<Row | null> {
  if (!SLUG_PATTERN.test(slug)) {
    return null
  }
  const db = await getDatabase()
  return (
    (
      await db.execute({
        sql: 'SELECT * FROM artifacts WHERE slug = ? AND deleted_at IS NULL AND expires_at > ?',
        args: [slug, now]
      })
    ).rows[0] ?? null
  )
}

async function ownedArtifact(caller: DesktopCaller, slug: string, now: number): Promise<Row> {
  const row = await liveArtifact(slug, now)
  if (!row || String(row.owner_user_id) !== caller.userId) {
    throw notFound()
  }
  return row
}

function sameToken(token: string, hash: string): boolean {
  const left = Buffer.from(hashToken(token))
  const right = Buffer.from(hash)
  return left.length === right.length && timingSafeEqual(left, right)
}

function assertEditToken(request: Request, row: Row, required: boolean): void {
  const token = request.headers.get('x-topo-edit-token')?.trim()
  if (!token) {
    if (required) {
      throw refuse(403, 'artifact_edit_token_required')
    }
    return
  }
  if (!sameToken(token, String(row.edit_token_hash))) {
    throw refuse(403, 'artifact_edit_token_invalid')
  }
}

export async function createArtifact(request: Request, now = Date.now()) {
  const caller = await requireDesktopCaller(request)
  const idempotencyKey = request.headers.get('idempotency-key')?.trim().slice(0, 200) || null
  const write = await readWrite(request)
  const db = await getDatabase()
  const origin = publicOrigin(request)
  if (idempotencyKey) {
    await db.execute({
      sql: 'DELETE FROM artifact_create_replays WHERE created_at < ?',
      args: [now - REPLAY_TTL_MS]
    })
    const replay = (
      await db.execute({
        sql: 'SELECT slug, edit_token FROM artifact_create_replays WHERE owner_user_id = ? AND idempotency_key = ?',
        args: [caller.userId, idempotencyKey]
      })
    ).rows[0]
    if (replay) {
      const row = await ownedArtifact(caller, String(replay.slug), now)
      return Response.json(
        { ...listItem(row, origin), editToken: String(replay.edit_token) },
        { status: 201, headers: { 'cache-control': 'no-store' } }
      )
    }
  }
  const slug = randomBytes(12).toString('base64url')
  const editToken = newOpaqueToken('tae')
  const rendered = renderArtifactHtml(write)
  await db.batch(
    [
      {
        sql: `INSERT INTO artifacts (slug, owner_user_id, org_id, title, original_file_name,
                source_content_type, content, rendered_html, byte_size, edit_token_hash,
                created_at, updated_at, expires_at, deleted_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        args: [
          slug,
          caller.userId,
          caller.activeOrgId,
          write.title ?? null,
          write.fileName,
          write.contentType,
          write.content,
          rendered,
          Buffer.byteLength(write.content),
          hashToken(editToken),
          now,
          now,
          now + ARTIFACT_TTL_MS
        ]
      },
      ...(idempotencyKey
        ? [
            {
              sql: `INSERT INTO artifact_create_replays (owner_user_id, idempotency_key, slug, edit_token, created_at)
                    VALUES (?, ?, ?, ?, ?)`,
              args: [caller.userId, idempotencyKey, slug, editToken, now]
            }
          ]
        : [])
    ],
    'write'
  )
  const row = await ownedArtifact(caller, slug, now)
  return Response.json(
    { ...listItem(row, origin), editToken },
    { status: 201, headers: { 'cache-control': 'no-store' } }
  )
}

export async function listArtifacts(request: Request, now = Date.now()) {
  const caller = await requireDesktopCaller(request)
  const cursor = new URL(request.url).searchParams.get('cursor')
  const [cursorCreated, cursorSlug] = cursor
    ? Buffer.from(cursor, 'base64url').toString().split(':')
    : []
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: `SELECT * FROM artifacts
            WHERE owner_user_id = ? AND deleted_at IS NULL AND expires_at > ?
              AND (? IS NULL OR created_at < ? OR (created_at = ? AND slug < ?))
            ORDER BY created_at DESC, slug DESC LIMIT ?`,
      args: [
        caller.userId,
        now,
        cursorCreated ?? null,
        Number(cursorCreated ?? 0),
        Number(cursorCreated ?? 0),
        cursorSlug ?? '',
        PAGE_SIZE + 1
      ]
    })
  ).rows
  const page = rows.slice(0, PAGE_SIZE)
  const last = page.at(-1)
  const origin = publicOrigin(request)
  return {
    artifacts: page.map((row) => listItem(row, origin)),
    ...(rows.length > PAGE_SIZE && last
      ? { nextCursor: Buffer.from(`${last.created_at}:${last.slug}`).toString('base64url') }
      : {})
  }
}

export async function updateArtifact(request: Request, slug: string, now = Date.now()) {
  const caller = await requireDesktopCaller(request)
  const row = await ownedArtifact(caller, slug, now)
  assertEditToken(request, row, true)
  const write = await readWrite(request)
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE artifacts SET title = ?, original_file_name = ?, source_content_type = ?, content = ?,
            rendered_html = ?, byte_size = ?, updated_at = ?, expires_at = ?
          WHERE slug = ?`,
    args: [
      write.title ?? null,
      write.fileName,
      write.contentType,
      write.content,
      renderArtifactHtml(write),
      Buffer.byteLength(write.content),
      now,
      now + ARTIFACT_TTL_MS,
      slug
    ]
  })
  return listItem(await ownedArtifact(caller, slug, now), publicOrigin(request))
}

export async function deleteArtifact(request: Request, slug: string, now = Date.now()) {
  const caller = await requireDesktopCaller(request)
  const row = await ownedArtifact(caller, slug, now)
  assertEditToken(request, row, false)
  const db = await getDatabase()
  // Why the content goes too: a deleted share must not keep the shared file around.
  await db.execute({
    sql: "UPDATE artifacts SET deleted_at = ?, content = '', rendered_html = '' WHERE slug = ?",
    args: [now, slug]
  })
  return noContent()
}

const SANDBOX_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  // Why sandboxed without allow-same-origin: shared HTML runs in an opaque origin, away from sign-in cookies.
  'content-security-policy': 'sandbox allow-scripts allow-popups allow-forms allow-modals',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'public, max-age=60'
}

export async function serveArtifact(slug: string, now = Date.now()): Promise<Response> {
  const row = await liveArtifact(slug, now)
  if (!row) {
    return new Response('This shared file does not exist or has expired.', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
    })
  }
  return new Response(String(row.rendered_html), { status: 200, headers: SANDBOX_HEADERS })
}
