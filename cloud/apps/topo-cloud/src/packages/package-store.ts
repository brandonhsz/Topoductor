// Shared skills, skill bundles and Topos: /v1/skill-packages, /v1/skill-shares, /v1/bot-packages and
// /v1/bot-shares, in the contract the desktop's skill-cloud-package-service and bot-share-client speak.
// An archive arrives through a signed form POST (upload policy), is read for its manifest at finalize,
// and leaves through short-lived download grants served by /v1/package-downloads/<token>.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Row } from '@libsql/client'
import { z } from 'zod'
import { requireDesktopCaller, type DesktopCaller } from '../auth/access-token-auth'
import { hashToken } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, noContent, readJsonBody } from '../http/json-endpoint'
import { publicOrigin } from '../http/public-origin'
import { deleteStoredBlobs, putStoredBlob, readStoredBlob } from '../storage/stored-blobs'
import { PackageArchiveError, readPackageArchiveManifest, type PackageKind } from './package-archive-manifest'

// Why 4 MB: Vercel refuses request bodies over 4.5 MB, and the archive arrives as one form POST.
export const PACKAGE_MAX_COMPRESSED_BYTES = 4 * 1024 * 1024
const OWNER_QUOTA_BYTES = 512 * 1024 * 1024
const UPLOAD_TTL_MS = 60 * 60 * 1000
const GRANT_TTL_MS = 15 * 60 * 1000
export const PACKAGE_CONTENT_TYPE = 'application/vnd.topo.skill+tar+gzip'
const ID = /^[A-Za-z0-9_-]{1,128}$/

type Kind = 'skill' | 'bot'

/** `{ code, message }`, which the desktop's skill request reads, plus the cloud's `error`. */
function fail(status: number, code: string): HttpError {
  return new HttpError(status, code, { code, message: code })
}

function newId(): string {
  return randomBytes(16).toString('base64url')
}

function checkId(value: string, code: string): string {
  if (!ID.test(value)) {
    throw fail(404, code)
  }
  return value
}

function iso(ms: unknown): string {
  return new Date(Number(ms)).toISOString()
}

function sameHash(token: string, hash: string): boolean {
  const left = Buffer.from(hashToken(token))
  const right = Buffer.from(hash)
  return left.length === right.length && timingSafeEqual(left, right)
}

function idempotencyKey(request: Request): string | null {
  return request.headers.get('idempotency-key')?.trim().slice(0, 200) || null
}

function packageKinds(kind: Kind): PackageKind[] {
  return kind === 'bot' ? ['bot'] : ['skill', 'bundle']
}

function versionBody(row: Row) {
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

function sharedVersionBody(row: Row) {
  return {
    ...versionBody(row),
    publisher: { displayName: typeof row.publisher_name === 'string' ? row.publisher_name : null },
    publishedAt: iso(row.created_at)
  }
}

function shareUrl(request: Request, kind: Kind, id: string): string {
  return `${publicOrigin(request)}/${kind === 'bot' ? 'bots' : 'skills'}/share/${id}`
}

async function livePackage(id: string): Promise<Row | null> {
  const db = await getDatabase()
  return (
    (await db.execute({ sql: 'SELECT * FROM packages WHERE id = ? AND deleted_at IS NULL', args: [id] })).rows[0] ??
    null
  )
}

async function ownedPackage(caller: DesktopCaller, id: string, kinds?: PackageKind[]): Promise<Row> {
  const row = await livePackage(checkId(id, 'skill_package_not_found'))
  if (!row || String(row.owner_user_id) !== caller.userId || (kinds && !kinds.includes(String(row.kind) as PackageKind))) {
    throw fail(404, 'skill_package_not_found')
  }
  return row
}

async function packageVersions(packageId: string): Promise<Row[]> {
  const db = await getDatabase()
  return (
    await db.execute({
      sql: 'SELECT * FROM package_versions WHERE package_id = ? ORDER BY created_at DESC, version_id DESC',
      args: [packageId]
    })
  ).rows
}

async function findVersion(packageId: string, versionId: string): Promise<Row | null> {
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

async function issueGrant(request: Request, version: Row, now: number) {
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

// ---- uploads -------------------------------------------------------------------------------------

const UploadSchema = z.object({
  expectedArchiveSha256: z.string().regex(/^[a-f0-9]{64}$/),
  expectedCompressedBytes: z.number().int().positive()
})

export async function createUpload(request: Request, now = Date.now()) {
  const caller = await requireDesktopCaller(request)
  const input = await readJsonBody(request, UploadSchema).catch(() => {
    throw fail(400, 'invalid_request')
  })
  if (input.expectedCompressedBytes > PACKAGE_MAX_COMPRESSED_BYTES) {
    throw fail(413, 'skill_package_compressed_size_limit')
  }
  const db = await getDatabase()
  const used = Number(
    (
      await db.execute({
        sql: `SELECT COALESCE(SUM(v.compressed_bytes), 0) AS used FROM package_versions v
              JOIN packages p ON p.id = v.package_id WHERE p.owner_user_id = ? AND p.deleted_at IS NULL`,
        args: [caller.userId]
      })
    ).rows[0]?.used ?? 0
  )
  if (used + input.expectedCompressedBytes > OWNER_QUOTA_BYTES) {
    throw fail(413, 'skill_package_storage_quota_exceeded')
  }
  const key = idempotencyKey(request)
  const token = randomBytes(32).toString('base64url')
  const existing = key
    ? (
        await db.execute({
          sql: 'SELECT * FROM package_uploads WHERE owner_user_id = ? AND idempotency_key = ?',
          args: [caller.userId, key]
        })
      ).rows[0]
    : undefined
  let id: string
  if (existing) {
    if (existing.version_id !== null) {
      // Why refused: the desktop then reads the package and finds the version this upload made.
      throw fail(409, 'skill_package_upload_finalized')
    }
    id = String(existing.id)
    await db.execute({
      sql: `UPDATE package_uploads SET upload_token_hash = ?, expected_sha256 = ?, expected_bytes = ?, expires_at = ?
            WHERE id = ?`,
      args: [hashToken(token), input.expectedArchiveSha256, input.expectedCompressedBytes, now + UPLOAD_TTL_MS, id]
    })
  } else {
    id = newId()
    await db.execute({
      sql: `INSERT INTO package_uploads (id, owner_user_id, org_id, idempotency_key, expected_sha256, expected_bytes,
              upload_token_hash, blob_id, package_id, version_id, created_at, expires_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
      args: [
        id,
        caller.userId,
        caller.activeOrgId,
        key,
        input.expectedArchiveSha256,
        input.expectedCompressedBytes,
        hashToken(token),
        now,
        now + UPLOAD_TTL_MS
      ]
    })
  }
  return {
    upload: {
      id,
      policy: {
        url: `${publicOrigin(request)}/v1/package-uploads/${id}`,
        fields: { token },
        expiresAt: new Date(now + UPLOAD_TTL_MS).toISOString()
      }
    }
  }
}

/** The signed form POST the desktop sends the archive with (skill-cloud-direct-upload). */
export async function receiveUploadContent(request: Request, uploadId: string, now = Date.now()) {
  checkId(uploadId, 'skill_package_upload_not_found')
  if (Number(request.headers.get('content-length') ?? 0) > PACKAGE_MAX_COMPRESSED_BYTES + 64 * 1024) {
    throw fail(413, 'skill_package_compressed_size_limit')
  }
  const form = await request.formData().catch(() => {
    throw fail(400, 'invalid_request')
  })
  const token = form.get('token')
  const file = form.get('file')
  const db = await getDatabase()
  const upload = (await db.execute({ sql: 'SELECT * FROM package_uploads WHERE id = ?', args: [uploadId] })).rows[0]
  if (
    !upload ||
    typeof token !== 'string' ||
    !sameHash(token, String(upload.upload_token_hash)) ||
    Number(upload.expires_at) < now ||
    upload.version_id !== null
  ) {
    throw fail(403, 'skill_package_upload_denied')
  }
  if (!(file instanceof Blob)) {
    throw fail(400, 'invalid_request')
  }
  const bytes = Buffer.from(await file.arrayBuffer())
  if (
    bytes.length !== Number(upload.expected_bytes) ||
    createHash('sha256').update(bytes).digest('hex') !== String(upload.expected_sha256)
  ) {
    throw fail(400, 'skill_package_upload_mismatch')
  }
  const blobId = await putStoredBlob(String(upload.owner_user_id), bytes, now)
  await db.execute({ sql: 'UPDATE package_uploads SET blob_id = ? WHERE id = ?', args: [blobId, uploadId] })
  if (upload.blob_id !== null) {
    await deleteStoredBlobs([String(upload.blob_id)])
  }
  return noContent()
}

const FinalizeSchema = z.object({ releaseNotes: z.string().max(16 * 1024).optional() })

export async function finalizeUpload(request: Request, uploadId: string, now = Date.now()) {
  const caller = await requireDesktopCaller(request)
  const input = await readJsonBody(request, FinalizeSchema).catch(() => {
    throw fail(400, 'invalid_request')
  })
  checkId(uploadId, 'skill_package_upload_not_found')
  const db = await getDatabase()
  const upload = (await db.execute({ sql: 'SELECT * FROM package_uploads WHERE id = ?', args: [uploadId] })).rows[0]
  if (!upload || String(upload.owner_user_id) !== caller.userId) {
    throw fail(404, 'skill_package_upload_not_found')
  }
  if (upload.version_id !== null) {
    const done = await findVersion(String(upload.package_id), String(upload.version_id))
    if (done) {
      return { version: versionBody(done) }
    }
  }
  if (upload.blob_id === null) {
    throw fail(409, 'skill_package_upload_incomplete')
  }
  const archive = await readStoredBlob(String(upload.blob_id))
  if (!archive) {
    throw fail(409, 'skill_package_upload_incomplete')
  }
  let manifest
  try {
    manifest = readPackageArchiveManifest(archive)
  } catch (error) {
    if (error instanceof PackageArchiveError) {
      throw fail(error.message === 'skill_package_expanded_size_limit' ? 413 : 400, error.message)
    }
    throw error
  }
  const existingPackage = (
    await db.execute({ sql: 'SELECT * FROM packages WHERE id = ?', args: [manifest.packageId] })
  ).rows[0]
  if (existingPackage) {
    if (String(existingPackage.owner_user_id) !== caller.userId) {
      throw fail(403, 'skill_package_forbidden')
    }
    if (existingPackage.deleted_at !== null) {
      throw fail(410, 'skill_package_deleted')
    }
    if (String(existingPackage.kind) !== manifest.kind) {
      throw fail(409, 'skill_package_kind_mismatch')
    }
  }
  const prior = await findVersion(manifest.packageId, manifest.versionId)
  if (prior) {
    if (String(prior.archive_sha256) !== String(upload.expected_sha256)) {
      throw fail(409, 'skill_package_version_exists')
    }
    await db.execute({
      sql: 'UPDATE package_uploads SET package_id = ?, version_id = ? WHERE id = ?',
      args: [manifest.packageId, manifest.versionId, uploadId]
    })
    return { version: versionBody(prior) }
  }
  await db.batch(
    [
      existingPackage
        ? {
            sql: 'UPDATE packages SET name = ?, description = ? WHERE id = ?',
            args: [manifest.name, manifest.description, manifest.packageId]
          }
        : {
            sql: `INSERT INTO packages (id, owner_user_id, org_id, kind, name, description, created_at, deleted_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
            args: [manifest.packageId, caller.userId, caller.activeOrgId, manifest.kind, manifest.name, manifest.description, now]
          },
      {
        sql: `INSERT INTO package_versions (package_id, version_id, name, description, package_digest, archive_sha256,
                compressed_bytes, blob_id, manifest_json, release_notes, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          manifest.packageId,
          manifest.versionId,
          manifest.name,
          manifest.description,
          manifest.packageDigest,
          String(upload.expected_sha256),
          Number(upload.expected_bytes),
          String(upload.blob_id),
          JSON.stringify(manifest.manifest),
          input.releaseNotes ?? '',
          now
        ]
      },
      {
        sql: 'UPDATE package_uploads SET package_id = ?, version_id = ? WHERE id = ?',
        args: [manifest.packageId, manifest.versionId, uploadId]
      }
    ],
    'write'
  )
  return { version: versionBody((await findVersion(manifest.packageId, manifest.versionId))!) }
}

// ---- packages ------------------------------------------------------------------------------------

export async function getPackage(request: Request, packageId: string) {
  const caller = await requireDesktopCaller(request)
  const row = await ownedPackage(caller, packageId)
  const db = await getDatabase()
  const shares = (
    await db.execute({
      sql: 'SELECT * FROM package_shares WHERE package_id = ? AND revoked_at IS NULL ORDER BY created_at',
      args: [packageId]
    })
  ).rows
  const kind: Kind = String(row.kind) === 'bot' ? 'bot' : 'skill'
  return {
    package: {
      id: String(row.id),
      name: String(row.name),
      description: String(row.description),
      createdAt: iso(row.created_at),
      canManage: true,
      versions: (await packageVersions(packageId)).map(versionBody),
      management: {
        shares: shares.map((share) => ({
          id: String(share.id),
          url: shareUrl(request, kind, String(share.id)),
          ...(share.pinned_version_id === null ? {} : { pinnedVersionId: String(share.pinned_version_id) }),
          createdAt: iso(share.created_at)
        }))
      }
    }
  }
}

export async function deletePackage(request: Request, packageId: string, now = Date.now()) {
  const caller = await requireDesktopCaller(request)
  await ownedPackage(caller, packageId)
  const versions = await packageVersions(packageId)
  const db = await getDatabase()
  await db.batch(
    [
      { sql: 'UPDATE packages SET deleted_at = ? WHERE id = ?', args: [now, packageId] },
      { sql: 'UPDATE package_shares SET revoked_at = ? WHERE package_id = ? AND revoked_at IS NULL', args: [now, packageId] },
      { sql: 'DELETE FROM package_download_grants WHERE package_id = ?', args: [packageId] }
    ],
    'write'
  )
  // Why the bytes go: a deleted package must not keep anyone's shared files around.
  await deleteStoredBlobs(versions.map((version) => String(version.blob_id)))
  return noContent()
}

export async function findPackageByName(request: Request, name: string, kind: Kind) {
  const caller = await requireDesktopCaller(request)
  const kinds = packageKinds(kind)
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: `SELECT id FROM packages WHERE owner_user_id = ? AND name = ? AND deleted_at IS NULL
              AND kind IN (${kinds.map(() => '?').join(', ')})
            ORDER BY created_at DESC LIMIT 1`,
      args: [caller.userId, name.slice(0, 128), ...kinds]
    })
  ).rows[0]
  if (!row) {
    throw fail(404, kind === 'bot' ? 'bot_package_not_found' : 'skill_package_not_found')
  }
  return { package: { id: String(row.id) } }
}

export async function grantOwnedVersion(request: Request, packageId: string, versionId: string, now = Date.now()) {
  const caller = await requireDesktopCaller(request)
  await ownedPackage(caller, packageId)
  const version = await findVersion(packageId, checkId(versionId, 'skill_package_version_not_found'))
  if (!version) {
    throw fail(404, 'skill_package_version_not_found')
  }
  return { grant: await issueGrant(request, version, now), version: versionBody(version) }
}

export async function servePackageDownload(token: string, now = Date.now()): Promise<Response> {
  const db = await getDatabase()
  const grant = (
    await db.execute({
      sql: 'SELECT * FROM package_download_grants WHERE token_hash = ? AND expires_at > ?',
      args: [hashToken(token.slice(0, 200)), now]
    })
  ).rows[0]
  const version = grant ? await findVersion(String(grant.package_id), String(grant.version_id)) : null
  const bytes = version ? await readStoredBlob(String(version.blob_id)) : null
  if (!bytes) {
    return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })
  }
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'content-type': PACKAGE_CONTENT_TYPE,
      'content-length': String(bytes.length),
      'cache-control': 'no-store'
    }
  })
}

// ---- shares --------------------------------------------------------------------------------------

async function liveShare(shareId: string, kind: Kind): Promise<Row | null> {
  if (!ID.test(shareId)) {
    return null
  }
  const db = await getDatabase()
  return (
    (
      await db.execute({
        sql: `SELECT s.* FROM package_shares s JOIN packages p ON p.id = s.package_id
              WHERE s.id = ? AND s.kind = ? AND s.revoked_at IS NULL AND p.deleted_at IS NULL`,
        args: [shareId, kind]
      })
    ).rows[0] ?? null
  )
}

/** The version a link serves now: its pin, else the package's newest. */
async function servedVersion(share: Row): Promise<Row | null> {
  if (share.pinned_version_id !== null) {
    return findVersion(String(share.package_id), String(share.pinned_version_id))
  }
  const newest = (await packageVersions(String(share.package_id)))[0]
  return newest ? findVersion(String(newest.package_id), String(newest.version_id)) : null
}

const SkillShareSchema = z.object({ pinnedVersionId: z.string().regex(ID).optional() })

export async function createSkillShare(request: Request, packageId: string, now = Date.now()) {
  const caller = await requireDesktopCaller(request)
  await ownedPackage(caller, packageId, packageKinds('skill'))
  const input = await readJsonBody(request, SkillShareSchema).catch(() => {
    throw fail(400, 'invalid_request')
  })
  const db = await getDatabase()
  const key = idempotencyKey(request)
  if (key) {
    const replay = (
      await db.execute({
        sql: 'SELECT id FROM package_shares WHERE owner_user_id = ? AND idempotency_key = ? AND package_id = ?',
        args: [caller.userId, key, packageId]
      })
    ).rows[0]
    if (replay) {
      return { share: { id: String(replay.id), url: shareUrl(request, 'skill', String(replay.id)) } }
    }
  }
  if (input.pinnedVersionId && !(await findVersion(packageId, input.pinnedVersionId))) {
    throw fail(404, 'skill_package_version_not_found')
  }
  const id = newId()
  await db.execute({
    sql: `INSERT INTO package_shares (id, package_id, kind, owner_user_id, pinned_version_id, canonical, idempotency_key, created_at, revoked_at)
          VALUES (?, ?, 'skill', ?, ?, 0, ?, ?, NULL)`,
    args: [id, packageId, caller.userId, input.pinnedVersionId ?? null, key, now]
  })
  return { share: { id, url: shareUrl(request, 'skill', id) } }
}

export async function listOwnedShares(request: Request, kind: Kind) {
  const caller = await requireDesktopCaller(request)
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: `SELECT s.*, p.name AS package_name, p.description AS package_description FROM package_shares s
            JOIN packages p ON p.id = s.package_id
            WHERE s.owner_user_id = ? AND s.kind = ? AND s.revoked_at IS NULL AND p.deleted_at IS NULL
            ORDER BY s.created_at DESC`,
      args: [caller.userId, kind]
    })
  ).rows
  return {
    shares: rows.map((row) => ({
      id: String(row.id),
      url: shareUrl(request, kind, String(row.id)),
      packageId: String(row.package_id),
      name: String(row.package_name),
      createdAt: iso(row.created_at),
      ...(kind === 'bot'
        ? { canonical: Number(row.canonical) === 1 }
        : { description: String(row.package_description) }),
      ...(row.pinned_version_id === null ? {} : { pinnedVersionId: String(row.pinned_version_id) })
    }))
  }
}

export async function revokeShare(request: Request, shareId: string, kind: Kind, now = Date.now()) {
  const caller = await requireDesktopCaller(request)
  const share = await liveShare(shareId, kind)
  if (!share || String(share.owner_user_id) !== caller.userId) {
    throw fail(404, `${kind}_share_not_found`)
  }
  const db = await getDatabase()
  await db.execute({ sql: 'UPDATE package_shares SET revoked_at = ? WHERE id = ?', args: [now, shareId] })
  return noContent()
}

export async function resolveSkillShare(shareId: string) {
  const share = await liveShare(shareId, 'skill')
  const version = share ? await servedVersion(share) : null
  if (!share || !version) {
    throw fail(404, 'skill_share_not_found')
  }
  return { share: { id: String(share.id), version: versionBody(version) } }
}

const SkillGrantSchema = z.object({
  versionId: z.string().regex(ID).optional(),
  installTarget: z.enum(['local', 'remote']).optional()
})

export async function grantSkillShare(request: Request, shareId: string, now = Date.now()) {
  const input = await readJsonBody(request, SkillGrantSchema).catch(() => {
    throw fail(400, 'invalid_request')
  })
  const share = await liveShare(shareId, 'skill')
  const served = share ? await servedVersion(share) : null
  if (!share || !served) {
    throw fail(404, 'skill_share_not_found')
  }
  let version = served
  if (input.versionId && input.versionId !== String(served.version_id)) {
    // Why only unpinned links reach other versions: a pinned link shares exactly one.
    const other = share.pinned_version_id === null ? await findVersion(String(share.package_id), input.versionId) : null
    if (!other) {
      throw fail(409, 'skill_share_version_unavailable')
    }
    version = other
  }
  return { grant: await issueGrant(request, version, now), version: versionBody(version) }
}

// ---- bot shares ----------------------------------------------------------------------------------

function botShareBody(request: Request, row: Row) {
  return {
    id: String(row.id),
    url: shareUrl(request, 'bot', String(row.id)),
    pinnedVersionId: String(row.pinned_version_id)
  }
}

const CanonicalSchema = z.object({ mode: z.literal('canonical'), pinnedVersionId: z.string().regex(ID) })

export async function canonicalBotShare(request: Request, packageId: string, now = Date.now()) {
  const caller = await requireDesktopCaller(request)
  await ownedPackage(caller, packageId, ['bot'])
  const input = await readJsonBody(request, CanonicalSchema).catch(() => {
    throw fail(400, 'invalid_request')
  })
  if (!(await findVersion(packageId, input.pinnedVersionId))) {
    throw fail(404, 'bot_package_version_not_found')
  }
  const db = await getDatabase()
  const current = (
    await db.execute({
      sql: `SELECT * FROM package_shares WHERE package_id = ? AND kind = 'bot' AND canonical = 1 AND revoked_at IS NULL`,
      args: [packageId]
    })
  ).rows[0]
  if (current) {
    await db.execute({
      sql: 'UPDATE package_shares SET pinned_version_id = ? WHERE id = ?',
      args: [input.pinnedVersionId, String(current.id)]
    })
    return { share: { ...botShareBody(request, { ...current, pinned_version_id: input.pinnedVersionId } as Row), created: false } }
  }
  const id = newId()
  await db.execute({
    sql: `INSERT INTO package_shares (id, package_id, kind, owner_user_id, pinned_version_id, canonical, idempotency_key, created_at, revoked_at)
          VALUES (?, ?, 'bot', ?, ?, 1, ?, ?, NULL)`,
    args: [id, packageId, caller.userId, input.pinnedVersionId, idempotencyKey(request), now]
  })
  return { share: { id, url: shareUrl(request, 'bot', id), pinnedVersionId: input.pinnedVersionId, created: true } }
}

const RepointSchema = z.object({ pinnedVersionId: z.string().regex(ID), expectedVersionId: z.string().regex(ID) })

export async function repointBotShare(request: Request, shareId: string) {
  const caller = await requireDesktopCaller(request)
  const input = await readJsonBody(request, RepointSchema).catch(() => {
    throw fail(400, 'invalid_request')
  })
  const share = await liveShare(shareId, 'bot')
  if (!share || String(share.owner_user_id) !== caller.userId) {
    throw fail(404, 'bot_share_not_found')
  }
  if (String(share.pinned_version_id) === input.pinnedVersionId) {
    return { share: botShareBody(request, share) }
  }
  if (String(share.pinned_version_id) !== input.expectedVersionId) {
    throw fail(409, 'bot_share_moved')
  }
  if (!(await findVersion(String(share.package_id), input.pinnedVersionId))) {
    throw fail(404, 'bot_package_version_not_found')
  }
  const db = await getDatabase()
  await db.execute({
    sql: 'UPDATE package_shares SET pinned_version_id = ? WHERE id = ?',
    args: [input.pinnedVersionId, shareId]
  })
  return { share: botShareBody(request, { ...share, pinned_version_id: input.pinnedVersionId } as Row) }
}

async function botShareVersion(shareId: string, versionId: string | null): Promise<Row> {
  const share = await liveShare(shareId, 'bot')
  const version = share ? await servedVersion(share) : null
  if (!share || !version) {
    throw fail(404, 'bot_share_not_found')
  }
  if (versionId && versionId !== String(version.version_id)) {
    throw fail(409, 'bot_share_moved')
  }
  return version
}

export async function resolveBotShare(request: Request, shareId: string) {
  const versionId = new URL(request.url).searchParams.get('versionId')
  return { share: { version: sharedVersionBody(await botShareVersion(shareId, versionId)) } }
}

const BotGrantSchema = z.object({ versionId: z.string().regex(ID) })

export async function grantBotShare(request: Request, shareId: string, now = Date.now()) {
  const input = await readJsonBody(request, BotGrantSchema).catch(() => {
    throw fail(400, 'invalid_request')
  })
  const version = await botShareVersion(shareId, input.versionId)
  return { grant: await issueGrant(request, version, now), version: sharedVersionBody(version) }
}

// ---- landing pages -------------------------------------------------------------------------------

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

/** The https link's page: names what is shared and hands it to Topo through `topo://`. */
export async function shareLandingPage(shareId: string, kind: Kind): Promise<Response> {
  const share = await liveShare(shareId, kind)
  const version = share ? await servedVersion(share) : null
  const label = kind === 'bot' ? 'Topo' : 'skill'
  if (!share || !version) {
    return new Response(`This shared ${label} link was stopped or never existed.`, {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
    })
  }
  const manifest = JSON.parse(String(version.manifest_json)) as { displayName?: unknown }
  const title = escapeHtml(typeof manifest.displayName === 'string' ? manifest.displayName : String(version.name))
  const description = escapeHtml(String(version.description))
  const deepLink = `topo://${kind === 'bot' ? 'bots' : 'skills'}/share/${encodeURIComponent(shareId)}`
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Topo</title>
<style>:root{color-scheme:light dark}body{font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:560px;margin:64px auto;padding:0 16px}
a.button{display:inline-block;padding:10px 16px;border-radius:8px;background:#111;color:#fff;text-decoration:none}
@media (prefers-color-scheme:dark){a.button{background:#fff;color:#111}}p.muted{opacity:.7}</style></head>
<body><p class="muted">Shared ${label}</p><h1>${title}</h1><p>${description}</p>
<p><a class="button" href="${deepLink}">Open in Topo</a></p>
<p class="muted">Don't have Topo? <a href="https://github.com/brandonhsz/Topoductor/releases/latest">Download it</a>, then open this link again.</p>
</body></html>`,
    { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } }
  )
}
