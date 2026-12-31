import type { ExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import type { ThreadState } from '../../../../src/shared/threads/thread-wire'

type CountedThread = Pick<ThreadState, 'id' | 'snoozedForMs' | 'snoozedUntil'>

const KEPT = 1_000
// Kept this long past its end, as a listing may still show it snoozed.
const LONGEST_TIMER_MS = 24 * 60 * 60_000

// By snooze, on this phone's clock. The computer counts down only in the reply that brought the row and
// may send that count again later, so the first one seen of a snooze holds. One over as it came is due at once.
const deadlines = new Map<string, number>()

const snoozeKey = (hostId: string, exec: ExecutionHostId | undefined, thread: CountedThread) =>
  JSON.stringify([hostId, exec ?? '', thread.id, thread.snoozedUntil])

/** Starts the count of each snooze as its reply lands. */
function noteThreadSnoozes(
  hostId: string,
  exec: ExecutionHostId | undefined,
  threads: Iterable<CountedThread>
): void {
  for (const thread of threads) {
    if (thread.snoozedForMs === undefined) {
      continue
    }
    const key = snoozeKey(hostId, exec, thread)
    if (!deadlines.has(key)) {
      deadlines.set(key, Date.now() + thread.snoozedForMs)
    }
  }
  if (deadlines.size > KEPT) {
    for (const [key, until] of deadlines) {
      // One just past may still be listed as snoozed, and would start over.
      if (until < Date.now() - LONGEST_TIMER_MS) {
        deadlines.delete(key)
      }
    }
  }
}

export function noteRowSnoozes(
  hostId: string,
  exec: ExecutionHostId | undefined,
  rows: readonly { agents?: readonly { thread?: CountedThread }[] }[]
): void {
  noteThreadSnoozes(
    hostId,
    exec,
    rows.flatMap(({ agents }) =>
      Array.isArray(agents) ? agents.flatMap(({ thread }) => (thread ? [thread] : [])) : []
    )
  )
}

export function threadSnoozeDeadline(
  hostId: string,
  exec: ExecutionHostId | undefined,
  thread: CountedThread
): number | undefined {
  return thread.snoozedForMs === undefined || thread.snoozedForMs <= 0
    ? thread.snoozedForMs
    : deadlines.get(snoozeKey(hostId, exec, thread))
}
