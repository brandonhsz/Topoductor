import type { RuntimeStatus } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import {
  ORCHESTRATION_CHAT_LINEAGE_RUNTIME_CAPABILITY,
  ORCHESTRATION_CLIENT_AGENT_ASKS_RUNTIME_CAPABILITY,
  ORCHESTRATION_PAIRED_WORKER_APPROVALS_RUNTIME_CAPABILITY,
  ORCHESTRATION_PAIRED_WORKER_DOCK_OWNER_RUNTIME_CAPABILITY,
  ORCHESTRATION_PEER_BOT_MAIL_RUNTIME_CAPABILITY,
  ORCHESTRATION_PEER_MAIL_FILES_RUNTIME_CAPABILITY,
  ORCHESTRATION_PEER_MAIL_RUNTIME_CAPABILITY,
  ORCHESTRATION_PEER_MAIL_TYPES_RUNTIME_CAPABILITY,
  ORCHESTRATION_REMOTE_OWNED_WORKERS_RUNTIME_CAPABILITY,
  ORCHESTRATION_TEAMMATE_PEER_MAIL_RUNTIME_CAPABILITY
} from '../../../../shared/orchestration/orchestration-runtime-capabilities'
import type { RpcCallerScope } from '../callers/rpc-caller-scope'

// Their methods are refused to a limited link; hidden, its home keeps the reviewed federation attach path.
const HIDDEN_FROM_LIMITED_ACCESS: ReadonlySet<string> = new Set([
  ORCHESTRATION_REMOTE_OWNED_WORKERS_RUNTIME_CAPABILITY,
  ORCHESTRATION_CHAT_LINEAGE_RUNTIME_CAPABILITY,
  ORCHESTRATION_PEER_MAIL_RUNTIME_CAPABILITY,
  ORCHESTRATION_PEER_MAIL_TYPES_RUNTIME_CAPABILITY,
  ORCHESTRATION_PEER_BOT_MAIL_RUNTIME_CAPABILITY,
  ORCHESTRATION_PEER_MAIL_FILES_RUNTIME_CAPABILITY,
  ORCHESTRATION_CLIENT_AGENT_ASKS_RUNTIME_CAPABILITY,
  ORCHESTRATION_TEAMMATE_PEER_MAIL_RUNTIME_CAPABILITY,
  ORCHESTRATION_PAIRED_WORKER_APPROVALS_RUNTIME_CAPABILITY,
  ORCHESTRATION_PAIRED_WORKER_DOCK_OWNER_RUNTIME_CAPABILITY
])

/** The status a caller reads: a limited link is not offered capabilities it could not use. */
export function statusForCallerScope(
  status: RuntimeStatus,
  scope: RpcCallerScope | undefined
): RuntimeStatus {
  const limited = scope && scope.kind !== 'owner' && scope.kind !== 'bot-share' && scope.limited
  if (!limited || !status.capabilities) {
    return status
  }
  return {
    ...status,
    capabilities: status.capabilities.filter(
      (capability) => !HIDDEN_FROM_LIMITED_ACCESS.has(capability)
    )
  }
}
