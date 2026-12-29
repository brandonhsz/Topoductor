import { HOSTS_BEFORE, isMethodMissing } from '#shared/older-versions/hosts-before'
import {
  formatTopoSessionAddress,
  isTopoSessionId
} from '../../../../../shared/agent-session/identity/topo-session-address'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

/**
 * A chat's Topo session ID: its `/clear` root's, which the host derives from the session records.
 * Null for an id that is not a Topo session id.
 */
export async function resolveStructuredSessionTopoSessionId(
  target: RuntimeClientTarget,
  sessionId: string
): Promise<string | null> {
  if (!isTopoSessionId(sessionId)) {
    return null
  }
  try {
    const result = await callRuntimeRpc(target, 'orchestration.sessionAddress', { sessionId })
    return result.topoSessionId
  } catch (error) {
    // Why: a host that predates the method routes the current session's ID to the same chat.
    if (isMethodMissing(error, HOSTS_BEFORE.v1_4_220)) {
      return formatTopoSessionAddress(sessionId)
    }
    throw error
  }
}
