// A bot's last week at a glance: its automation runs and the chats it was active in.
import type { AutomationRunStatus } from '../automations/history/automation-run'

export const BOT_METRICS_DAYS = 7

export type BotMetrics = {
  runs: { total: number; failed: number }
  /** Chats with activity in the window, Home Chat included. */
  chats: number
}

/** Runs that never started on purpose are not runs; these ended in failure. */
const SKIPPED: ReadonlySet<AutomationRunStatus> = new Set([
  'skipped_precheck',
  'skipped_missed',
  'skipped_unavailable',
  'skipped_needs_interactive_auth'
])
const FAILED: ReadonlySet<AutomationRunStatus> = new Set(['dispatch_failed', 'paused'])

export function botMetrics(
  runs: readonly { status: AutomationRunStatus; createdAt: number }[],
  chats: readonly { lastActivityAt: number }[],
  now: number
): BotMetrics {
  const since = now - BOT_METRICS_DAYS * 24 * 60 * 60 * 1000
  const recent = runs.filter((run) => run.createdAt >= since && !SKIPPED.has(run.status))
  return {
    runs: { total: recent.length, failed: recent.filter((run) => FAILED.has(run.status)).length },
    chats: chats.filter((chat) => chat.lastActivityAt >= since).length
  }
}
