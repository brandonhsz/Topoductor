import { getDatabase } from '../database/topo-cloud-database'
import { bearerToken, HttpError } from '../http/json-endpoint'
import { toDesktopSession, type DesktopSession } from './desktop-sessions'
import { hashToken } from './opaque-tokens'

/** Who a desktop access token speaks for: the account, its active organization and its session. */
export type DesktopCaller = {
  userId: string
  email: string
  displayName: string | null
  activeOrgId: string
  session: DesktopSession
}

export async function resolveAccessToken(
  accessToken: string,
  now = Date.now()
): Promise<DesktopCaller | null> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: `SELECT s.*, u.email AS user_email, u.display_name AS user_display_name
            FROM access_tokens a
            JOIN desktop_sessions s ON s.id = a.session_id
            JOIN users u ON u.id = a.user_id
            WHERE a.token_hash = ? AND a.expires_at > ? AND s.revoked_at IS NULL`,
      args: [hashToken(accessToken), now]
    })
  ).rows[0]
  if (!row) {
    return null
  }
  const session = toDesktopSession(row)
  return {
    userId: session.userId,
    email: String(row.user_email),
    displayName: typeof row.user_display_name === 'string' ? row.user_display_name : null,
    activeOrgId: session.activeOrgId,
    session
  }
}

/** The bearer caller of a desktop route, or a 401 the desktop answers with one refresh. */
export async function requireDesktopCaller(request: Request): Promise<DesktopCaller> {
  const token = bearerToken(request)
  const caller = token ? await resolveAccessToken(token) : null
  if (!caller) {
    throw new HttpError(401, 'invalid_token')
  }
  return caller
}
