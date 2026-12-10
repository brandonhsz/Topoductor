// Package reads, deletes, owner download grants and the grant download itself.
import { requireDesktopCaller } from '../auth/access-token-auth'
import { hashToken } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { noContent } from '../http/json-endpoint'
import { deleteStoredBlobs, readStoredBlob } from '../storage/stored-blobs'
import {
  PACKAGE_CONTENT_TYPE,
  fail,
  checkId,
  iso,
  packageKinds,
  versionBody,
  shareUrl,
  ownedPackage,
  packageVersions,
  findVersion,
  issueGrant,
  type Kind,
} from './package-records'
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

