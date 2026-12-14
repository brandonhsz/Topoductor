import { findUserById, type UserAccount } from '../accounts/user-accounts'
import { hashToken, newOpaqueToken } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'

export const WEB_SESSION_COOKIE = 'topo_cloud_web'
const WEB_SESSION_TTL_MS = 30 * 24 * 60 * 60_000

/** The browser's own sign-in to this site, apart from any desktop session. */
export async function createWebSession(
  userId: string,
  now = Date.now()
): Promise<{ token: string; expiresAt: number }> {
  const db = await getDatabase()
  const token = newOpaqueToken('tcw')
  const expiresAt = now + WEB_SESSION_TTL_MS
  await db.batch(
    [
      { sql: 'DELETE FROM web_sessions WHERE expires_at <= ?', args: [now] },
      {
        sql: 'INSERT INTO web_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
        args: [hashToken(token), userId, now, expiresAt]
      }
    ],
    'write'
  )
  return { token, expiresAt }
}

export async function resolveWebSession(
  token: string | undefined,
  now = Date.now()
): Promise<UserAccount | null> {
  if (!token) {
    return null
  }
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT user_id FROM web_sessions WHERE token_hash = ? AND expires_at > ?',
      args: [hashToken(token), now]
    })
  ).rows[0]
  return row ? findUserById(String(row.user_id)) : null
}

export async function revokeWebSession(token: string): Promise<void> {
  const db = await getDatabase()
  await db.execute({ sql: 'DELETE FROM web_sessions WHERE token_hash = ?', args: [hashToken(token)] })
}

export async function revokeAllWebSessions(userId: string): Promise<void> {
  const db = await getDatabase()
  await db.execute({ sql: 'DELETE FROM web_sessions WHERE user_id = ?', args: [userId] })
}

export function readCookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=')
    if (key === name) {
      return decodeURIComponent(value.join('='))
    }
  }
  return undefined
}

export function webSessionCookie(request: Request, token: string | null, expiresAt = 0): string {
  const secure = new URL(request.url).protocol === 'https:' || process.env.NODE_ENV === 'production'
  return [
    `${WEB_SESSION_COOKIE}=${token ?? ''}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    token ? `Expires=${new Date(expiresAt).toUTCString()}` : 'Max-Age=0',
    ...(secure ? ['Secure'] : [])
  ].join('; ')
}
