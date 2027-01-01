import {
  getStructuredAgentSessionHost,
  onStructuredAgentSessionHostChanged
} from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import type { TopoRuntimeService } from '../../topo-runtime'

// A cancelled switch needn't start another turn. Reconnect open handoffs on host install.
export function watchBotHandoffLimits(runtime: TopoRuntimeService, db: OrchestrationDb) {
  let stop: (() => void) | undefined
  const follow = () => {
    stop?.()
    const host = getStructuredAgentSessionHost()
    if (!host?.usageLimitContinue) {
      return
    }
    const changed = (only?: string) => {
      void import('../../rpc/methods/orchestration/messaging/bot-request-outcome')
        .then(({ recheckBotHandoffs }) => recheckBotHandoffs(runtime, db, only))
        .catch((error: unknown) => console.warn('[bots] could not check a held handoff', error))
    }
    stop = host.usageLimitContinue.onDispositionChange(changed)
    changed()
  }
  follow()
  const unregister = onStructuredAgentSessionHostChanged(follow)
  return () => {
    unregister()
    stop?.()
  }
}
