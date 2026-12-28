import type { TopoRuntimeService } from '../../topo-runtime'
import type { AgentMailPart } from '../mailbox/agent-mail-part'

export type FederationRuntime = Pick<
  TopoRuntimeService,
  | 'syncOrchestrationFederatedDispatch'
  | 'getOrchestrationDb'
  | 'resolveOrchestrationWorkerServer'
  | 'callOrchestrationWorkerServer'
> & { parts: { mail: Pick<AgentMailPart, 'notifyMessageArrived'> } }
