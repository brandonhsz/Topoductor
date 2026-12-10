import type { Row } from '@libsql/client'
import { getDatabase } from '../database/topo-cloud-database'
import type { AuthorizationGrant } from './authorization-codes'
import {
  base64UrlSha256,
  hashToken,
  newOpaqueToken,
  newRecordId,
  sealWithToken,
  unsealWithToken
} from './opaque-tokens'

export const ACCESS_TOKEN_TTL_MS = 60 * 60_000
const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60_000
// The desktop replays an unanswered refresh inside this window and must get the same successor.
export const REFRESH_ROTATION_GRACE_MS = 60_000

export type DesktopSession = {
  id: string
  userId: string
  activeOrgId: string
  clientId: string
  localProfileId: string
  machineId: string | null
  signedInAt: number
  revokedAt: number | null
}

export type IssuedDesktopTokens = {
  session: DesktopSession
  accessToken: string
  refreshToken: string
  expiresAt: number
}

export class RefreshTokenRejectedError extends Error {
  constructor() {
    super('invalid_refresh_token')
  }
}

export function toDesktopSession(row: Row): DesktopSession {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    activeOrgId: String(row.active_org_id),
    clientId: String(row.client_id),
    localProfileId: String(row.local_profile_id),
    machineId: typeof row.machine_id === 'string' ? row.machine_id : null,
    signedInAt: Number(row.signed_in_at),
    revokedAt: row.revoked_at === null ? null : Number(row.revoked_at)
  }
}

/** Stable per account and desktop profile, so a fresh sign-in keeps the same cloud profile. */
export function cloudProfileId(userId: string, localProfileId: string): string {
  return `cp_${base64UrlSha256(`${userId}\0${localProfileId}`).slice(0, 32)}`
}

async function insertAccessToken(session: DesktopSession, now: number) {
  const db = await getDatabase()
  const accessToken = newOpaqueToken('tca')
  const expiresAt = now + ACCESS_TOKEN_TTL_MS
  await db.execute({
    sql: 'INSERT INTO access_tokens (token_hash, session_id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    args: [hashToken(accessToken), session.id, session.userId, now, expiresAt]
  })
  return { accessToken, expiresAt }
}

function refreshTokenInsert(sessionId: string, refreshToken: string, now: number) {
  return {
    sql: 'INSERT INTO refresh_tokens (token_hash, session_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    args: [hashToken(refreshToken), sessionId, now, now + REFRESH_TOKEN_TTL_MS]
  }
}

export async function createDesktopSession(
  grant: AuthorizationGrant,
  machineId: string | null,
  now = Date.now()
): Promise<IssuedDesktopTokens> {
  const db = await getDatabase()
  const session: DesktopSession = {
    id: newRecordId('ses'),
    userId: grant.userId,
    activeOrgId: grant.orgId,
    clientId: grant.clientId,
    localProfileId: grant.localProfileId,
    machineId,
    signedInAt: now,
    revokedAt: null
  }
  const refreshToken = newOpaqueToken('tcr')
  await db.batch(
    [
      {
        sql: `INSERT INTO desktop_sessions (id, user_id, active_org_id, client_id, local_profile_id,
                machine_id, machine_label, machine_platform, signed_in_at, last_used_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          session.id,
          session.userId,
          session.activeOrgId,
          session.clientId,
          session.localProfileId,
          machineId,
          grant.machineLabel ?? null,
          grant.machinePlatform ?? null,
          now,
          now
        ]
      },
      refreshTokenInsert(session.id, refreshToken, now)
    ],
    'write'
  )
  return { session, refreshToken, ...(await insertAccessToken(session, now)) }
}

type RefreshTokenLookup = {
  session: DesktopSession
  rotatedAt: number | null
  successorSealed: string | null
}

async function lookUpRefreshToken(refreshToken: string, now: number): Promise<RefreshTokenLookup | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: `SELECT s.*, r.rotated_at AS token_rotated_at, r.successor_sealed AS token_successor
            FROM refresh_tokens r JOIN desktop_sessions s ON s.id = r.session_id
            WHERE r.token_hash = ? AND r.expires_at > ?`,
      args: [hashToken(refreshToken), now]
    })
  ).rows[0]
  if (!row || row.revoked_at !== null) {
    return null
  }
  return {
    session: toDesktopSession(row),
    rotatedAt: row.token_rotated_at === null ? null : Number(row.token_rotated_at),
    successorSealed: typeof row.token_successor === 'string' ? row.token_successor : null
  }
}

/** The session a refresh token proves: the current one, or its predecessor inside the grace. */
export async function sessionForRefreshToken(
  refreshToken: string,
  now = Date.now()
): Promise<DesktopSession | null> {
  const found = await lookUpRefreshToken(refreshToken, now)
  if (!found) {
    return null
  }
  return found.rotatedAt === null || now - found.rotatedAt <= REFRESH_ROTATION_GRACE_MS
    ? found.session
    : null
}

/**
 * Rotates the refresh token. A replay of the previous token inside the grace gets the same successor
 * (sealed with the previous token, so only its holder can read it); later reuse revokes the session.
 */
export async function refreshDesktopSession(
  refreshToken: string,
  machineId: string | null,
  now = Date.now()
): Promise<IssuedDesktopTokens> {
  const db = await getDatabase()
  const found = await lookUpRefreshToken(refreshToken, now)
  if (!found) {
    throw new RefreshTokenRejectedError()
  }
  let successor: string | null = null
  if (found.rotatedAt === null) {
    const candidate = newOpaqueToken('tcr')
    await db.execute(refreshTokenInsert(found.session.id, candidate, now))
    const claimed = await db.execute({
      sql: `UPDATE refresh_tokens SET rotated_at = ?, successor_sealed = ?
            WHERE token_hash = ? AND rotated_at IS NULL`,
      args: [now, sealWithToken(refreshToken, candidate), hashToken(refreshToken)]
    })
    if (claimed.rowsAffected === 1) {
      successor = candidate
    } else {
      // A concurrent refresh rotated it first; answer with that successor instead.
      await db.execute({
        sql: 'DELETE FROM refresh_tokens WHERE token_hash = ?',
        args: [hashToken(candidate)]
      })
      return refreshDesktopSession(refreshToken, machineId, now)
    }
  } else if (now - found.rotatedAt <= REFRESH_ROTATION_GRACE_MS && found.successorSealed) {
    successor = unsealWithToken(refreshToken, found.successorSealed)
  }
  if (!successor) {
    await revokeDesktopSession(found.session.id, now)
    throw new RefreshTokenRejectedError()
  }
  const session = await touchDesktopSession(found.session, machineId, now)
  return { session, refreshToken: successor, ...(await insertAccessToken(session, now)) }
}

/** A fresh access token beside the refresh token the desktop already holds. */
export async function reissueAccessToken(
  session: DesktopSession,
  now = Date.now()
): Promise<{ accessToken: string; expiresAt: number }> {
  return insertAccessToken(session, now)
}

async function touchDesktopSession(
  session: DesktopSession,
  machineId: string | null,
  now: number
): Promise<DesktopSession> {
  const db = await getDatabase()
  const bindMachine = machineId !== null && session.machineId === null
  await db.execute({
    sql: `UPDATE desktop_sessions SET last_used_at = ?, machine_id = COALESCE(machine_id, ?)
          WHERE id = ?`,
    args: [now, bindMachine ? machineId : null, session.id]
  })
  return bindMachine ? { ...session, machineId } : session
}

export async function bindSessionMachine(sessionId: string, machineId: string): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: 'UPDATE desktop_sessions SET machine_id = ? WHERE id = ? AND machine_id IS NULL',
    args: [machineId, sessionId]
  })
}

export async function setSessionActiveOrg(sessionId: string, orgId: string): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: 'UPDATE desktop_sessions SET active_org_id = ? WHERE id = ?',
    args: [orgId, sessionId]
  })
}

export async function revokeDesktopSession(sessionId: string, now = Date.now()): Promise<void> {
  const db = await getDatabase()
  await db.batch(
    [
      {
        sql: 'UPDATE desktop_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?',
        args: [now, sessionId]
      },
      { sql: 'DELETE FROM access_tokens WHERE session_id = ?', args: [sessionId] },
      { sql: 'DELETE FROM connector_tokens WHERE session_id = ?', args: [sessionId] }
    ],
    'write'
  )
}

/** Signs every desktop and host of this account out. */
export async function revokeAllDesktopSessions(userId: string, now = Date.now()): Promise<void> {
  const db = await getDatabase()
  await db.batch(
    [
      {
        sql: 'UPDATE desktop_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
        args: [now, userId]
      },
      { sql: 'DELETE FROM access_tokens WHERE user_id = ?', args: [userId] },
      { sql: 'DELETE FROM connector_tokens WHERE user_id = ?', args: [userId] }
    ],
    'write'
  )
}

export async function countActiveDesktopSessions(userId: string): Promise<number> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT COUNT(*) AS n FROM desktop_sessions WHERE user_id = ? AND revoked_at IS NULL',
      args: [userId]
    })
  ).rows[0]
  return Number(row?.n ?? 0)
}
