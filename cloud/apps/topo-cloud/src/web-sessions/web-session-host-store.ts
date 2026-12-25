import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'
import { webSessionHostOnlineMs } from './web-session-poll-pacing'
import { HOST_WITHOUT_PRIVATE_FOLDERS, type WebSessionRecord } from './web-session-store'

export type WebSessionHostRepo = { id: string; name: string }

export type WebSessionHost = {
  machineId: string
  label: string
  platform: string
  topoVersion: string
  webClient: boolean
  online: boolean
  lastSeenAt: number
  repos: WebSessionHostRepo[] | null
  /** The host can give a session one person's own folder workspace. */
  privateFolders: boolean
}

function parseRepos(value: unknown): WebSessionHostRepo[] | null {
  if (typeof value !== 'string') {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? (parsed as WebSessionHostRepo[]) : null
  } catch {
    return null
  }
}

export async function upsertHost(
  userId: string,
  host: {
    machineId: string
    label: string
    platform: string
    topoVersion: string
    webClient: boolean
    repos?: readonly WebSessionHostRepo[]
    privateFolders?: boolean
  },
  now = Date.now()
): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO web_session_hosts (user_id, machine_id, label, platform, topo_version, web_client, last_seen_at,
            repos_json, private_folders) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (user_id, machine_id) DO UPDATE SET label = excluded.label,
            platform = excluded.platform, topo_version = excluded.topo_version,
            web_client = excluded.web_client, last_seen_at = excluded.last_seen_at,
            repos_json = excluded.repos_json, private_folders = excluded.private_folders`,
    args: [
      userId,
      host.machineId,
      host.label,
      host.platform,
      host.topoVersion,
      host.webClient ? 1 : 0,
      now,
      host.repos ? JSON.stringify(host.repos.map(({ id, name }) => ({ id, name }))) : null,
      host.privateFolders ? 1 : 0
    ]
  })
}

export async function touchHost(userId: string, machineId: string, now = Date.now()): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: 'UPDATE web_session_hosts SET last_seen_at = ? WHERE user_id = ? AND machine_id = ?',
    args: [now, userId, machineId]
  })
}

export async function listHosts(userId: string, now = Date.now()): Promise<WebSessionHost[]> {
  const db = await getDatabase()
  const rows = (
    await db.execute({
      sql: 'SELECT * FROM web_session_hosts WHERE user_id = ? ORDER BY last_seen_at DESC',
      args: [userId]
    })
  ).rows
  const onlineMs = webSessionHostOnlineMs()
  return rows.map((row) => ({
    machineId: String(row.machine_id),
    label: String(row.label),
    platform: String(row.platform),
    topoVersion: String(row.topo_version),
    webClient: Number(row.web_client) === 1,
    online: now - Number(row.last_seen_at) <= onlineMs,
    lastSeenAt: Number(row.last_seen_at),
    repos: parseRepos(row.repos_json),
    privateFolders: Number(row.private_folders) === 1
  }))
}

export async function findHost(userId: string, machineId: string, now = Date.now()) {
  return (await listHosts(userId, now)).find((host) => host.machineId === machineId) ?? null
}

/** Refuses to open a private-folder session on a host that has since lost private folders. */
export async function requirePrivateFolderHost(session: WebSessionRecord, now = Date.now()) {
  if (!session.privateFolderName) {
    return
  }
  if ((await findHost(session.userId, session.machineId, now))?.privateFolders !== true) {
    throw new HttpError(409, HOST_WITHOUT_PRIVATE_FOLDERS)
  }
}

/** Sessions the host started from Topo itself: listed here once, so a stop from this page reaches
 *  them and the poll's reconcile does not end them. A row already here (even stopped) is kept. */
export async function adoptHostSessions(
  userId: string,
  machineId: string,
  started: readonly { sessionId: string; expiresAt: number; privateFolderName?: string }[],
  maxTtlMs: number,
  now = Date.now()
): Promise<void> {
  const live = started.filter((session) => session.expiresAt > now)
  if (live.length === 0) {
    return
  }
  const db = await getDatabase()
  await db.batch(
    live.map(({ sessionId, expiresAt, privateFolderName }) => {
      const capped = Math.min(expiresAt, now + maxTtlMs)
      return {
        sql: `INSERT OR IGNORE INTO remote_web_sessions (id, user_id, machine_id, state, ttl_ms,
                created_at, expires_at, updated_at, private_folder_name) VALUES (?, ?, ?, 'ready', ?, ?, ?, ?, ?)`,
        args: [sessionId, userId, machineId, capped - now, now, capped, now, privateFolderName ?? null]
      }
    }),
    'write'
  )
}
