import type { Row } from '@libsql/client'
import { newRecordId } from '../auth/opaque-tokens'
import { wakeConnectorHosts } from '../connector/connector-wake'
import { getDatabase } from '../database/topo-cloud-database'

export const WEB_SESSION_COMMAND_LEASE_MS = 30_000
export const WEB_SESSION_LIVE_LIMIT = 5
export const RECONCILE_COMMAND_PREFIX = 'reconcile-'

export type WebSessionState = 'starting' | 'ready' | 'stopping' | 'stopped' | 'failed'
const ENDED_STATES: readonly WebSessionState[] = ['stopped', 'failed']

export type WebSessionRecord = {
  id: string
  userId: string
  machineId: string
  state: WebSessionState
  createdAt: number
  expiresAt: number
  error: string | null
  /** The session works in this person's own folder workspace on the host. */
  privateFolderName: string | null
}

export type HostCommand = {
  id: string
  sessionId: string
  kind: 'open' | 'stop'
  browserPublicKey?: string
  visibleRepoIds?: string[]
  privateFolder?: { name: string }
  expiresAt: number
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function repoIds(value: unknown): string[] | null {
  try {
    const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : null
    return Array.isArray(parsed) ? parsed.map(String) : null
  } catch {
    return null
  }
}

function toSession(row: Row): WebSessionRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    machineId: String(row.machine_id),
    state: String(row.state) as WebSessionState,
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
    error: text(row.error),
    privateFolderName: text(row.private_folder_name)
  }
}

/** Expiry ends a session whatever its stored state says. */
export function effectiveState(session: WebSessionRecord, now = Date.now()): WebSessionState {
  return session.expiresAt <= now && !ENDED_STATES.includes(session.state) ? 'stopped' : session.state
}

export function isLive(session: WebSessionRecord, now = Date.now()): boolean {
  return !ENDED_STATES.includes(effectiveState(session, now))
}

export async function findSession(id: string): Promise<WebSessionRecord | null> {
  const db = await getDatabase()
  const row = (await db.execute({ sql: 'SELECT * FROM remote_web_sessions WHERE id = ?', args: [id] }))
    .rows[0]
  return row ? toSession(row) : null
}

export async function listSessions(userId: string, now = Date.now()): Promise<WebSessionRecord[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: 'SELECT * FROM remote_web_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 100',
      args: [userId]
    })
  ).rows.map(toSession)
  const live = rows.filter((session) => isLive(session, now))
  const ended = rows.filter((session) => !isLive(session, now)).slice(0, 10)
  return [...live, ...ended].map((session) => ({ ...session, state: effectiveState(session, now) }))
}

async function insertCommand(
  session: WebSessionRecord,
  kind: 'open' | 'stop',
  browserPublicKey: string | null,
  now: number
): Promise<string> {
  const db = await getDatabase()
  const id = newRecordId('wsc')
  await db.execute({
    sql: `INSERT INTO remote_web_session_commands (id, session_id, user_id, machine_id, kind,
            browser_public_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [id, session.id, session.userId, session.machineId, kind, browserPublicKey, now]
  })
  await wakeConnectorHosts([session])
  return id
}

export async function createSession(
  userId: string,
  machineId: string,
  ttlMs: number,
  browserPublicKey: string,
  visibleRepoIds: readonly string[] | null = null,
  now = Date.now(),
  privateFolderName: string | null = null
): Promise<{ sessionId: string; commandId: string }> {
  const db = await getDatabase()
  const session: WebSessionRecord = {
    id: newRecordId('wss'),
    userId,
    machineId,
    state: 'starting',
    createdAt: now,
    expiresAt: now + ttlMs,
    error: null,
    privateFolderName
  }
  await db.execute({
    sql: `INSERT INTO remote_web_sessions (id, user_id, machine_id, state, ttl_ms, created_at,
            expires_at, updated_at, visible_repo_ids_json, private_folder_name)
          VALUES (?, ?, ?, 'starting', ?, ?, ?, ?, ?, ?)`,
    args: [
      session.id,
      userId,
      machineId,
      ttlMs,
      now,
      session.expiresAt,
      now,
      // A private folder never also names repos: the host shows that session none.
      !privateFolderName && visibleRepoIds && visibleRepoIds.length > 0
        ? JSON.stringify(visibleRepoIds)
        : null,
      privateFolderName
    ]
  })
  return { sessionId: session.id, commandId: await insertCommand(session, 'open', browserPublicKey, now) }
}

export function openCommand(session: WebSessionRecord, browserPublicKey: string, now = Date.now()) {
  return insertCommand(session, 'open', browserPublicKey, now)
}

/** A stop with the host gone ends the session at once; the host reconciles when it comes back. */
export async function stopSession(
  session: WebSessionRecord,
  hostOnline: boolean,
  now = Date.now()
): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: `UPDATE remote_web_sessions SET state = ?, updated_at = ?, stopped_at = ?
          WHERE id = ? AND state NOT IN ('stopped', 'failed')`,
    args: [hostOnline ? 'stopping' : 'stopped', now, hostOnline ? null : now, session.id]
  })
  // Pending opens die with the session.
  await db.execute({
    sql: `UPDATE remote_web_session_commands SET completed_at = ?, error = 'session_ended'
          WHERE session_id = ? AND kind = 'open' AND completed_at IS NULL`,
    args: [now, session.id]
  })
  if (hostOnline) {
    await insertCommand(session, 'stop', null, now)
  }
}

export const HOST_WITHOUT_PRIVATE_FOLDERS = 'host_without_private_folders'

export async function leaseCommands(
  userId: string,
  machineId: string,
  active: readonly string[],
  hostHoldsPrivateFolders: boolean,
  now = Date.now()
): Promise<HostCommand[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: `SELECT c.*, s.expires_at AS session_expires_at,
              s.visible_repo_ids_json AS session_visible_repo_ids,
              s.private_folder_name AS session_private_folder_name FROM remote_web_session_commands c
            JOIN remote_web_sessions s ON s.id = c.session_id
            WHERE c.user_id = ? AND c.machine_id = ? AND c.completed_at IS NULL
              AND (c.leased_at IS NULL OR c.leased_at <= ?)
            ORDER BY c.created_at`,
      args: [userId, machineId, now - WEB_SESSION_COMMAND_LEASE_MS]
    })
  ).rows
  // A host that predates private folders drops the folder and would open the session to its
  // projects, so its opens of a private-folder session fail instead of reaching it.
  const refused = hostHoldsPrivateFolders
    ? []
    : rows.filter((row) => String(row.kind) !== 'stop' && text(row.session_private_folder_name))
  if (refused.length > 0) {
    await db.batch(
      refused.map((row) => ({
        sql: `UPDATE remote_web_session_commands SET completed_at = ?, error = ?
              WHERE id = ? AND completed_at IS NULL`,
        args: [now, HOST_WITHOUT_PRIVATE_FOLDERS, String(row.id)]
      })),
      'write'
    )
  }
  const commands: HostCommand[] = rows.filter((row) => !refused.includes(row)).map((row) => {
    const kind = String(row.kind) === 'stop' ? 'stop' : 'open'
    const visibleRepoIds = kind === 'open' ? repoIds(row.session_visible_repo_ids) : null
    const privateFolderName = kind === 'open' ? text(row.session_private_folder_name) : null
    return {
      id: String(row.id),
      sessionId: String(row.session_id),
      kind,
      ...(text(row.browser_public_key) ? { browserPublicKey: String(row.browser_public_key) } : {}),
      ...(visibleRepoIds ? { visibleRepoIds } : {}),
      ...(privateFolderName ? { privateFolder: { name: privateFolderName } } : {}),
      expiresAt: Number(row.session_expires_at)
    }
  })
  if (commands.length > 0) {
    await db.batch(
      commands.map((command) => ({
        sql: 'UPDATE remote_web_session_commands SET leased_at = ? WHERE id = ?',
        args: [now, command.id]
      })),
      'write'
    )
  }
  const stopping = new Set(commands.filter((c) => c.kind === 'stop').map((c) => c.sessionId))
  for (const sessionId of active) {
    if (stopping.has(sessionId)) {
      continue
    }
    const session = await findSession(sessionId)
    const ours = session && session.userId === userId && session.machineId === machineId
    if (!ours || !isLive(session, now) || session.state === 'stopping') {
      commands.push({ id: `${RECONCILE_COMMAND_PREFIX}${sessionId}`, sessionId, kind: 'stop', expiresAt: 0 })
    }
  }
  return commands
}

export type CommandResult =
  | { commandId: string; ok: true; sealedOffer: string }
  | { commandId: string; ok: false; error: string }

export type SessionReport = { sessionId: string; state: 'ready' | 'stopped' | 'failed'; error?: string }

export async function recordResults(
  userId: string,
  machineId: string,
  results: readonly CommandResult[],
  sessions: readonly SessionReport[],
  now = Date.now()
): Promise<void> {
  const db = await getDatabase()
  const statements = []
  for (const result of results) {
    if (result.commandId.startsWith(RECONCILE_COMMAND_PREFIX)) {
      continue
    }
    statements.push({
      sql: `UPDATE remote_web_session_commands SET completed_at = ?, sealed_offer = ?, error = ?
            WHERE id = ? AND user_id = ? AND machine_id = ? AND completed_at IS NULL`,
      args: [
        now,
        result.ok ? result.sealedOffer : null,
        result.ok ? null : result.error,
        result.commandId,
        userId,
        machineId
      ]
    })
  }
  for (const report of sessions) {
    statements.push(
      report.state === 'ready'
        ? {
            // Never revives a session that ended or expired.
            sql: `UPDATE remote_web_sessions SET state = 'ready', updated_at = ?
                  WHERE id = ? AND user_id = ? AND machine_id = ? AND state = 'starting' AND expires_at > ?`,
            args: [now, report.sessionId, userId, machineId, now]
          }
        : {
            sql: `UPDATE remote_web_sessions SET state = ?, updated_at = ?,
                    stopped_at = COALESCE(stopped_at, ?), error = COALESCE(?, error)
                  WHERE id = ? AND user_id = ? AND machine_id = ?
                    AND state NOT IN ('stopped', 'failed')`,
            args: [
              report.state,
              now,
              now,
              report.error ?? null,
              report.sessionId,
              userId,
              machineId
            ]
          }
    )
    if (report.state !== 'ready') {
      // The host is done with the session, so its stop (and any open still waiting) is settled too.
      statements.push({
        sql: `UPDATE remote_web_session_commands SET completed_at = ?,
                error = CASE WHEN kind = 'open' THEN COALESCE(error, 'session_ended') ELSE error END
              WHERE session_id = ? AND user_id = ? AND machine_id = ? AND completed_at IS NULL`,
        args: [now, report.sessionId, userId, machineId]
      })
    }
  }
  if (statements.length > 0) {
    await db.batch(statements, 'write')
  }
}

export async function readCommand(commandId: string) {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT * FROM remote_web_session_commands WHERE id = ?',
      args: [commandId]
    })
  ).rows[0]
  if (!row) {
    return null
  }
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    userId: String(row.user_id),
    completedAt: row.completed_at === null ? null : Number(row.completed_at),
    sealedOffer: text(row.sealed_offer),
    error: text(row.error)
  }
}
