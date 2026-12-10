// Skill and Topo links: create, list, resolve signed out, repoint, revoke and grant downloads.
import type { Row } from '@libsql/client'
import { z } from 'zod'
import { requireDesktopCaller } from '../auth/access-token-auth'
import { getDatabase } from '../database/topo-cloud-database'
import { noContent, readJsonBody } from '../http/json-endpoint'
import {
  ID,
  fail,
  newId,
  iso,
  idempotencyKey,
  packageKinds,
  versionBody,
  sharedVersionBody,
  shareUrl,
  ownedPackage,
  packageVersions,
  findVersion,
  issueGrant,
  type Kind,
} from './package-records'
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
