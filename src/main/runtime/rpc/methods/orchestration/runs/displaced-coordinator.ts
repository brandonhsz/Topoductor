import type { DisplacedCoordinator } from '../../../../../../shared/orchestration/displaced-coordinator'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { RunRow } from '../../../../orchestration/db/orchestration-records'
import type { TopoRuntimeService } from '../../../../topo-runtime'
import {
  mailboxAddressOf,
  runBoundToCoordinator,
  runCoordinatorKey,
  type OrchestrationCoordinatorKey
} from '../../../../orchestration/addressing/orchestration-caller-identity'
import { observeChatAssignee } from '../../../../orchestration/workers/lifecycle/chat-assignee'

/** The other coordinator `before` was bound to; undefined when it had none or `caller` held it. */
export function describeDisplacedCoordinator(
  runtime: Pick<TopoRuntimeService, 'getLiveTerminalPaneKey' | 'getTerminalLivenessVerdict'>,
  db: OrchestrationDb,
  before: RunRow | undefined,
  caller: OrchestrationCoordinatorKey
): DisplacedCoordinator | undefined {
  if (!before || runBoundToCoordinator(before, caller)) {
    return undefined
  }
  const previous = runCoordinatorKey(before)
  const address = mailboxAddressOf(previous)
  // A terminal moved to another pane keeps its handle.
  if (address === null || address === mailboxAddressOf(caller)) {
    return undefined
  }
  return {
    address,
    consumerGeneration: before.consumer_generation,
    liveness: coordinatorLiveness(runtime, db, previous)
  }
}

function coordinatorLiveness(
  runtime: Pick<TopoRuntimeService, 'getLiveTerminalPaneKey' | 'getTerminalLivenessVerdict'>,
  db: OrchestrationDb,
  { topoSessionId, terminalHandle }: OrchestrationCoordinatorKey
): DisplacedCoordinator['liveness'] {
  if (topoSessionId !== null) {
    return observeChatAssignee(topoSessionId, db).status
  }
  if (terminalHandle === null) {
    return 'unverifiable'
  }
  const verdict = runtime.getTerminalLivenessVerdict(terminalHandle)
  // A pane whose host lost contact keeps its key, so the verdict decides first.
  if (
    verdict?.status !== 'unverifiable' &&
    runtime.getLiveTerminalPaneKey(terminalHandle) !== null
  ) {
    return 'live'
  }
  return verdict?.status ?? 'unverifiable'
}
