// Package uploads: the signed form POST the desktop sends an archive with, and finalize, which reads
// the archive's manifest and records the package version.
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { requireDesktopCaller } from '../auth/access-token-auth'
import { hashToken } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { noContent, readJsonBody } from '../http/json-endpoint'
import { publicOrigin } from '../http/public-origin'
import { deleteStoredBlobs, putStoredBlob, readStoredBlob } from '../storage/stored-blobs'
import { PackageArchiveError, readPackageArchiveManifest } from './package-archive-manifest'
import {
  PACKAGE_MAX_COMPRESSED_BYTES,
  OWNER_QUOTA_BYTES,
  UPLOAD_TTL_MS,
  fail,
  newId,
  checkId,
  sameHash,
  idempotencyKey,
  versionBody,
  findVersion,
} from './package-records'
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

