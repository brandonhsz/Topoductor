import type { BotItem } from '../../../src/shared/bots/items/bot-items'
import type { SheetActivity } from '../bots/core/bot-sheet-operations'
import { MADRIGUERA_TEMPLATE_NAME_PREFIX } from './madriguera-words'

/** One line of Actividad: what is planned, what waits on the owner, what is under way, what is done. */
export type MadrigueraEntry = {
  key: string
  phase: 'planned' | 'needsYou' | 'working' | 'done'
  title: string
  at: number | null
  /** An item, which opens on its own page. */
  item?: number
  /** A run that did not finish well. */
  failed?: boolean
}

const DONE_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000
const FAILED_RUNS: ReadonlySet<string> = new Set([
  'cancelled',
  'dispatch_failed',
  'skipped_unavailable',
  'skipped_needs_interactive_auth'
])

/** A schedule's name without the template's "Madriguera: " lead. */
export function scheduleTitle(name: string): string {
  return name.startsWith(MADRIGUERA_TEMPLATE_NAME_PREFIX)
    ? name.slice(MADRIGUERA_TEMPLATE_NAME_PREFIX.length)
    : name
}

/** Actividad's lines, newest first within each phase; done reaches back a week. */
export function madrigueraTimeline(
  activity: SheetActivity | null,
  items: readonly BotItem[] | null,
  now: number
): MadrigueraEntry[] {
  const entries: MadrigueraEntry[] = []
  for (const row of activity?.automations ?? []) {
    if (row.automation.enabled) {
      entries.push({
        key: `schedule:${row.key}`,
        phase: 'planned',
        title: scheduleTitle(row.automation.name),
        at: row.automation.nextRunAt
      })
    }
  }
  for (const row of activity?.inProgress ?? []) {
    entries.push({
      key: `working:${row.key}`,
      phase: 'working',
      title: row.kind === 'run' ? scheduleTitle(row.automationName) : row.title,
      at: row.kind === 'run' ? row.at : null
    })
  }
  for (const row of activity?.completed ?? []) {
    if (row.kind === 'run' && now - row.at < DONE_DAYS * DAY_MS) {
      entries.push({
        key: `run:${row.key}`,
        phase: 'done',
        title: scheduleTitle(row.automationName),
        at: row.at,
        ...(row.status && FAILED_RUNS.has(row.status) ? { failed: true } : {})
      })
    }
  }
  for (const item of items ?? []) {
    const phase = itemPhase(item, now)
    if (phase) {
      entries.push({
        key: `item:${item.uid}`,
        phase,
        title: item.title,
        at: phase === 'done' ? item.closedAt : item.lastActivityAt,
        item: item.number
      })
    }
  }
  return entries.sort((a, b) =>
    a.phase === 'planned' && b.phase === 'planned'
      ? (a.at ?? 0) - (b.at ?? 0)
      : (b.at ?? 0) - (a.at ?? 0)
  )
}

function itemPhase(item: BotItem, now: number): MadrigueraEntry['phase'] | null {
  switch (item.status) {
    case 'needs_you':
      return 'needsYou'
    case 'planned':
      return 'planned'
    case 'working':
    case 'waiting':
      return 'working'
    case 'done':
      return item.closedAt !== null && now - item.closedAt < DONE_DAYS * DAY_MS ? 'done' : null
    case 'canceled':
      return null
  }
}
