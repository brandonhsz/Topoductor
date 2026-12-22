// Share links: anyone holding a session's token opens it in their own browser, no account needed.
// The host mints the token and keeps it; the cloud stores only its hash.
import { z } from 'zod'
import { hashToken } from '../auth/opaque-tokens'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError, readJsonBody } from '../http/json-endpoint'
import { isSameOriginPost } from '../web/web-form-routes'
import { effectiveState, findSession, isLive, openCommand, readCommand } from './web-session-store'
import { findHost, requirePrivateFolderHost } from './web-session-host-store'

const OPEN_WINDOW_MS = 10 * 60_000
export const SHARE_OPENS_PER_WINDOW = 20

export const SHARE_TOKEN = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const BROWSER_PUBLIC_KEY = z.string().regex(/^[A-Za-z0-9_-]{87}$/)
export const HOST_SHARES = z
  .array(z.object({ sessionId: z.string().min(1).max(128), tokenHash: z.string().regex(/^[0-9a-f]{64}$/) }))
  .max(32)

/** Binds each share hash to a session of this host; a session never moves to another host. */
export async function recordShareHashes(
  userId: string,
  machineId: string,
  shares: z.infer<typeof HOST_SHARES>
): Promise<void> {
  if (shares.length === 0) {
    return
  }
  const db = await getDatabase()
  await db.batch(
    shares.map(({ sessionId, tokenHash }) => ({
      sql: `UPDATE remote_web_sessions SET share_token_hash = ?
            WHERE id = ? AND user_id = ? AND machine_id = ? AND share_token_hash IS NOT ?`,
      args: [tokenHash, sessionId, userId, machineId, tokenHash]
    })),
    'write'
  )
}

async function sharedSession(request: Request, token: string) {
  if (!isSameOriginPost(request)) {
    throw new HttpError(403, 'forbidden')
  }
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT id FROM remote_web_sessions WHERE share_token_hash = ?',
      args: [hashToken(token)]
    })
  ).rows[0]
  const session = row ? await findSession(String(row.id)) : null
  if (!session) {
    throw new HttpError(404, 'share_not_found')
  }
  return session
}

async function recentOpens(sessionId: string, now: number): Promise<number> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: `SELECT COUNT(*) AS opens FROM remote_web_session_commands
            WHERE session_id = ? AND kind = 'open' AND created_at > ?`,
      args: [sessionId, now - OPEN_WINDOW_MS]
    })
  ).rows[0]
  return Number(row?.opens ?? 0)
}

const OpenBody = z.object({ token: SHARE_TOKEN, browserPublicKey: BROWSER_PUBLIC_KEY })

/** POST /v1/web-sessions/share/open. */
export async function openSharedSession(request: Request) {
  const body = await readJsonBody(request, OpenBody)
  const session = await sharedSession(request, body.token)
  const now = Date.now()
  if (!isLive(session, now) || effectiveState(session, now) === 'stopping') {
    throw new HttpError(409, 'session_ended')
  }
  if ((await findHost(session.userId, session.machineId, now))?.online !== true) {
    throw new HttpError(409, 'host_offline')
  }
  await requirePrivateFolderHost(session, now)
  if ((await recentOpens(session.id, now)) >= SHARE_OPENS_PER_WINDOW) {
    throw new HttpError(429, 'too_many_opens')
  }
  return { commandId: await openCommand(session, body.browserPublicKey, now) }
}

const CommandBody = z.object({ token: SHARE_TOKEN, commandId: z.string().min(1).max(160) })

/** POST /v1/web-sessions/share/command: the share token proves the asker, not a cookie. */
export async function readSharedCommand(request: Request) {
  const body = await readJsonBody(request, CommandBody)
  const session = await sharedSession(request, body.token)
  const command = await readCommand(body.commandId)
  if (!command || command.sessionId !== session.id) {
    throw new HttpError(404, 'command_not_found')
  }
  const done = command.completedAt !== null
  return {
    state: !done ? 'pending' : command.sealedOffer ? 'done' : 'failed',
    ...(command.sealedOffer ? { sealedOffer: command.sealedOffer } : {}),
    ...(done && !command.sealedOffer ? { error: command.error ?? 'failed' } : {})
  }
}
