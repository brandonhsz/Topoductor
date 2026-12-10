// Records shared by the package routes. Shared skills, skill bundles and Topos: /v1/skill-packages, /v1/skill-shares, /v1/bot-packages and
// /v1/bot-shares, in the contract the desktop's skill-cloud-package-service and bot-share-client speak.
// An archive arrives through a signed form POST (upload policy), is read for its manifest at finalize,
// and leaves through short-lived download grants served by /v1/package-downloads/<token>.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { Row } from '@libsql/client'
import { type DesktopCaller } from '../auth/access-token-auth'
import { hashToken } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'
import { publicOrigin } from '../http/public-origin'
import { type PackageKind } from './package-archive-manifest'

// Why 4 MB: Vercel refuses request bodies over 4.5 MB, and the archive arrives as one form POST.
export const PACKAGE_MAX_COMPRESSED_BYTES = 4 * 1024 * 1024
export const OWNER_QUOTA_BYTES = 512 * 1024 * 1024
export const UPLOAD_TTL_MS = 60 * 60 * 1000
const GRANT_TTL_MS = 15 * 60 * 1000
export const PACKAGE_CONTENT_TYPE = 'application/vnd.topo.skill+tar+gzip'
export const ID = /^[A-Za-z0-9_-]{1,128}$/

export type Kind = 'skill' | 'bot'

/** `{ code, message }`, which the desktop's skill request reads, plus the cloud's `error`. */
export function fail(status: number, code: string): HttpError {
  return new HttpError(status, code, { code, message: code })
}

export function newId(): string {
  return randomBytes(16).toString('base64url')
}

export function checkId(value: string, code: string): string {
  if (!ID.test(value)) {
    throw fail(404, code)
  }
  return value
}

export function iso(ms: unknown): string {
  return new Date(Number(ms)).toISOString()
}

export function sameHash(token: string, hash: string): boolean {
  const left = Buffer.from(hashToken(token))
  const right = Buffer.from(hash)
  return left.length === right.length && timingSafeEqual(left, right)
}

export function idempotencyKey(request: Request): string | null {
  return request.headers.get('idempotency-key')?.trim().slice(0, 200) || null
}

export function packageKinds(kind: Kind): PackageKind[] {
  return kind === 'bot' ? ['bot'] : ['skill', 'bundle']
}

export function versionBody(row: Row) {
  return {
    packageId: String(row.package_id),
    versionId: String(row.version_id),
    name: String(row.name),
    description: String(row.description),
    packageDigest: String(row.package_digest),
    archiveSha256: String(row.archive_sha256),
    compressedBytes: Number(row.compressed_bytes),
    createdAt: iso(row.created_at),
    releaseNotes: String(row.release_notes),
    manifest: JSON.parse(String(row.manifest_json)) as Record<string, unknown>
  }
}

export function sharedVersionBody(row: Row) {
  return {
    ...versionBody(row),
    publisher: { displayName: typeof row.publisher_name === 'string' ? row.publisher_name : null },
    publishedAt: iso(row.created_at)
  }
}

export function shareUrl(request: Request, kind: Kind, id: string): string {
  return `${publicOrigin(request)}/${kind === 'bot' ? 'bots' : 'skills'}/share/${id}`
}

export async function livePackage(id: string): Promise<Row | null> {
  const db = await getDatabase()
  return (
    (await db.execute({ sql: 'SELECT * FROM packages WHERE id = ? AND deleted_at IS NULL', args: [id] })).rows[0] ??
    null
  )
}

export async function ownedPackage(caller: DesktopCaller, id: string, kinds?: PackageKind[]): Promise<Row> {
  const row = await livePackage(checkId(id, 'skill_package_not_found'))
  if (!row || String(row.owner_user_id) !== caller.userId || (kinds && !kinds.includes(String(row.kind) as PackageKind))) {
    throw fail(404, 'skill_package_not_found')
  }
  return row
}

export async function packageVersions(packageId: string): Promise<Row[]> {
  const db = await getDatabase()
  return (
    await db.execute({
      sql: 'SELECT * FROM package_versions WHERE package_id = ? ORDER BY created_at DESC, version_id DESC',
      args: [packageId]
    })
  ).rows
}

export async function findVersion(packageId: string, versionId: string): Promise<Row | null> {
  const db = await getDatabase()
  return (
    (
      await db.execute({
        sql: `SELECT v.*, u.display_name AS publisher_name FROM package_versions v
              JOIN packages p ON p.id = v.package_id JOIN users u ON u.id = p.owner_user_id
              WHERE v.package_id = ? AND v.version_id = ?`,
        args: [packageId, versionId]
      })
    ).rows[0] ?? null
  )
}

export async function issueGrant(request: Request, version: Row, now: number) {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = now + GRANT_TTL_MS
  const db = await getDatabase()
  await db.batch(
    [
      { sql: 'DELETE FROM package_download_grants WHERE expires_at < ?', args: [now] },
      {
        sql: 'INSERT INTO package_download_grants (token_hash, package_id, version_id, expires_at) VALUES (?, ?, ?, ?)',
        args: [hashToken(token), String(version.package_id), String(version.version_id), expiresAt]
      }
    ],
    'write'
  )
  return { url: `${publicOrigin(request)}/v1/package-downloads/${token}`, expiresAt: new Date(expiresAt).toISOString() }
}

