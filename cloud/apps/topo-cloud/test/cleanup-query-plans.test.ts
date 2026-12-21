import { createClient } from '@libsql/client'
import { describe, expect, it } from 'vitest'
import { applySchemaMigrations } from '../src/database/schema-migrations'

// Turso bills scanned rows; these run on every webhook, sign-in or session change.
const HOT_CLEANUPS = [
  'DELETE FROM github_webhook_deliveries WHERE received_at < ?',
  'DELETE FROM linear_webhook_deliveries WHERE received_at < ?',
  'DELETE FROM slack_event_receipts WHERE received_at < ?',
  'DELETE FROM connector_host_proof_nonces WHERE seen_at < ?',
  'DELETE FROM connector_tokens WHERE expires_at <= ?',
  'DELETE FROM web_sessions WHERE expires_at <= ?',
  'UPDATE remote_web_session_commands SET completed_at = 1 WHERE session_id = ?'
]

describe('frequent cleanups', () => {
  it.each(HOT_CLEANUPS)('reads only matching rows: %s', async (sql) => {
    const db = createClient({ url: ':memory:' })
    await applySchemaMigrations(db)
    const plan = await db.execute({ sql: `EXPLAIN QUERY PLAN ${sql}`, args: [1] })
    db.close()
    const steps = plan.rows.map((row) => String(row.detail))
    expect(steps).toHaveLength(1)
    expect(steps[0]).toMatch(/^SEARCH .* INDEX/)
  })
})
