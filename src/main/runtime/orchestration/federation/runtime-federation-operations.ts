import type {
  OrchestrationEnvironmentCallOptions,
  OrchestrationWorkerServer
} from './environment-transport'
import type { LinkedThreadOrigin } from '../../linked-threads/linked-thread-relay'
import { RemoteRuntimeClientError } from '../../../../shared/remote-runtime/remote-runtime-client-error'
import type { RuntimeOrchestrationEnvelope } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { TopoRuntimeWithHasExactPersistedTerminalSurfaceIdentity } from '../../workspaces/persisted-surfaces/has-exact-persisted-terminal-surface-identity'

export abstract class RuntimeFederationOperations extends TopoRuntimeWithHasExactPersistedTerminalSurfaceIdentity {
  async resolveOrchestrationWorkerServer(selector: string): Promise<OrchestrationWorkerServer> {
    return await this.orchestrationFederation.resolveWorkerServer(selector)
  }

  /** Every server paired to this host; none in a runtime that can't dial servers. */
  listOrchestrationWorkerServers(): Promise<readonly { environmentId: string; name: string }[]> {
    return this.orchestrationFederation.listWorkerServers()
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

  async syncOrchestrationFederatedDispatch(dispatchId: string): Promise<void> {
    await this.orchestrationFederation.syncDispatch(dispatchId)
  }

  syncOrchestrationFederatedDispatchAfterCurrent(dispatchId: string): Promise<void> {
    return this.orchestrationFederation.syncDispatchAfterCurrent(dispatchId)
  }

  ensureOrchestrationFederationRelay(runId?: string, options?: { keepAwake?: boolean }): void {
    this.orchestrationFederation.ensureRelay(runId, options)
  }

  stopOrchestrationFederationRelay(): void {
    this.orchestrationFederation.stopRelay()
  }
}
