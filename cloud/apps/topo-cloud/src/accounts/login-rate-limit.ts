import { getDatabase } from '../database/topo-cloud-database'
import { hashToken } from '../auth/opaque-tokens'

const WINDOW_MS = 15 * 60_000
const MAX_FAILURES = 10

/** One bucket per email and client IP; the key is hashed so the table holds no addresses. */
export function loginAttemptKey(kind: 'sign-in' | 'sign-up', email: string, ip: string): string {
  return hashToken(`${kind}\0${email.trim().toLowerCase()}\0${ip}`)
}

export async function isLoginThrottled(key: string, now = Date.now()): Promise<boolean> {
  const db = await getDatabase()
  const row = (
    await db.execute({
      sql: 'SELECT window_started_at, failures FROM login_attempts WHERE attempt_key = ?',
      args: [key]
    })
  ).rows[0]
  return (
    row !== undefined &&
    now - Number(row.window_started_at) < WINDOW_MS &&
    Number(row.failures) >= MAX_FAILURES
  )
}

export async function recordLoginFailure(key: string, now = Date.now()): Promise<void> {
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO login_attempts (attempt_key, window_started_at, failures) VALUES (?, ?, 1)
          ON CONFLICT(attempt_key) DO UPDATE SET
            failures = CASE WHEN ? - window_started_at >= ? THEN 1 ELSE failures + 1 END,
            window_started_at = CASE WHEN ? - window_started_at >= ? THEN ? ELSE window_started_at END`,
    args: [key, now, now, WINDOW_MS, now, WINDOW_MS, now]
  })
}

export async function clearLoginFailures(key: string): Promise<void> {
  const db = await getDatabase()
  await db.execute({ sql: 'DELETE FROM login_attempts WHERE attempt_key = ?', args: [key] })
}
