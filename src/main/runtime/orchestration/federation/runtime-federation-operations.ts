import type {
  OrchestrationEnvironmentCallOptions,
  OrchestrationWorkerServer
} from './environment-transport'
import type { LinkedThreadOrigin } from '../../linked-threads/linked-thread-relay'
import { RemoteRuntimeClientError } from '../../../../shared/remote-runtime/remote-runtime-client-error'
import type { RuntimeOrchestrationEnvelope } from '../../../../shared/runtime-rpc-envelope'
import { TopoRuntimeWithHasExactPersistedTerminalSurfaceIdentity } from '../../workspaces/persisted-surfaces/has-exact-persisted-terminal-surface-identity'

export abstract class RuntimeFederationOperations extends TopoRuntimeWithHasExactPersistedTerminalSurfaceIdentity {
  resolveOrchestrationWorkerServer(selector: string): OrchestrationWorkerServer {
    return this.orchestrationFederation.resolveWorkerServer(selector)
  }

  /** A server this host is paired with, for relaying a read-only linked thread to a viewer. */
  async resolveLinkedThreadOrigin(selector: string): Promise<LinkedThreadOrigin> {
    const transport = this.orchestrationEnvironmentTransport
    if (!transport?.pairedConnection) {
      throw new RemoteRuntimeClientError(
        'remote_runtime_unavailable',
        'This host cannot reach other servers to show their threads.'
      )
    }
    return transport.pairedConnection(selector)
  }

  callOrchestrationWorkerServer(
    selector: string,
    method: string,
    params: unknown,
    timeoutMs?: number,
    envelope?: RuntimeOrchestrationEnvelope,
    internal?: OrchestrationEnvironmentCallOptions
  ): Promise<unknown> {
    return this.orchestrationFederation.callWorkerServer(
      selector,
      method,
      params,
      timeoutMs,
      envelope,
      internal
    )
  }

  syncOrchestrationFederation(runId?: string): Promise<void> {
    return this.orchestrationFederation.sync(runId)
  }

  syncOrchestrationFederatedDispatch(dispatchId: string): Promise<void> {
    return this.orchestrationFederation.syncDispatch(dispatchId)
  }

  syncOrchestrationFederatedDispatchAfterCurrent(dispatchId: string): Promise<void> {
    return this.orchestrationFederation.syncDispatchAfterCurrent(dispatchId)
  }

  ensureOrchestrationFederationRelay(runId?: string): void {
    this.orchestrationFederation.ensureRelay(runId)
  }

  stopOrchestrationFederationRelay(): void {
    this.orchestrationFederation.stopRelay()
  }
}
