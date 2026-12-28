import { getDatabase } from '../database/topo-cloud-database'
import { hashToken } from '../auth/opaque-tokens'

const WINDOW_MS = 15 * 60_000
const MAX_ATTEMPTS = 10

/** An IPv6 caller usually holds a whole /64, so changing address inside it must not reset the count. */
function addressBlock(ip: string): string {
  if (!ip.includes(':') || ip.includes('.')) {
    return ip
  }
  const [head = '', tail] = ip.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const gap = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length)
  return [...left, ...Array.from({ length: gap }, () => '0'), ...right]
    .slice(0, 4)
    .map((group) => group.toLowerCase().replace(/^0+(?=.)/, ''))
    .join(':')
}

/** One bucket per email and client address; the key is hashed so the table holds no addresses. */
export function loginAttemptKey(kind: 'sign-in' | 'sign-up', email: string, ip: string): string {
  return hashToken(`${kind}\0${email.trim().toLowerCase()}\0${addressBlock(ip)}`)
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
