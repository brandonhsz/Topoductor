import { getDatabase } from '../database/topo-cloud-database'
import { hashToken } from '../auth/opaque-tokens'

const WINDOW_MS = 15 * 60_000
const MAX_ATTEMPTS = 10

/** One bucket per email and client IP; the key is hashed so the table holds no addresses. */
export function loginAttemptKey(kind: 'sign-in' | 'sign-up', email: string, ip: string): string {
  return hashToken(`${kind}\0${email.trim().toLowerCase()}\0${ip}`)
}

/**
 * Counts an attempt and says whether it may go on. Call it before the password check: counting
 * afterwards let a burst of parallel guesses through.
 */
export async function takeLoginAttempt(key: string, now = Date.now()): Promise<boolean> {
  const db = await getDatabase()
  const { rows } = await db.execute({
    sql: `INSERT INTO login_attempts (attempt_key, window_started_at, failures) VALUES (?, ?, 1)
          ON CONFLICT(attempt_key) DO UPDATE SET
            failures = CASE WHEN ? - window_started_at >= ? THEN 1 ELSE failures + 1 END,
            window_started_at = CASE WHEN ? - window_started_at >= ? THEN ? ELSE window_started_at END
          RETURNING failures`,
    args: [key, now, now, WINDOW_MS, now, WINDOW_MS, now]
  })
  return Number(rows[0]?.failures) <= MAX_ATTEMPTS
}

export async function clearLoginAttempts(key: string): Promise<void> {
  const db = await getDatabase()
  await db.execute({ sql: 'DELETE FROM login_attempts WHERE attempt_key = ?', args: [key] })
}
