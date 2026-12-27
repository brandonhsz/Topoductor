// A session's own background job waking that session, sent as Topo's background-wake sender.
import {
  parseTopoSessionAddress,
  type TopoSessionId
} from '../../../../../shared/agent-session/identity/topo-session-address'
import { isBackgroundWakeSender } from '../../../../../shared/orchestration/mailbox/background-wake-sender'
import type { OrchestrationSessionCaller } from '../../addressing/orchestration-caller-identity'
import { canonicalTopoSessionId } from '../../addressing/session-lineage/canonical-topo-session-id'
import type { OrchestrationDb } from '../../db/orchestration-db'
import { currentRunCoordinatorTopoSessionId } from '../../db/runs/run-coordinator-topo-session'

/** A send that may go as the background-wake sender: a question or status, only to the caller's own
 *  chat, the Run it coordinates, or its own Dispatch. Anything else keeps the caller's own name. */
export function isOwnBackgroundWakeSend(
  params: { from?: unknown; to?: unknown; type?: unknown },
  caller: OrchestrationSessionCaller,
  db: OrchestrationDb
): boolean {
  const { from, to, type } = params
  if (typeof from !== 'string' || !isBackgroundWakeSender(from) || typeof to !== 'string') {
    return false
  }
  // A wake tells the chat its job ended; it never carries a report or hands over work.
  if (type !== undefined && type !== 'question' && type !== 'status') {
    return false
  }
  const isCaller = (sessionId: TopoSessionId | null) =>
    sessionId !== null && canonicalTopoSessionId(sessionId) === caller.topoSessionId
  if (to.startsWith('run:')) {
    const run = db.runs.getRun(to.slice('run:'.length))
    return run !== undefined && isCaller(currentRunCoordinatorTopoSessionId(run))
  }
  if (to.startsWith('dispatch:')) {
    const own = db.dispatchLookup.getActiveDispatchForIdentity(
      caller.address,
      caller.paneKey ?? undefined
    )
    return own?.id === to.slice('dispatch:'.length)
  }
  return isCaller(parseTopoSessionAddress(to))
}
