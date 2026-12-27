import type { LinkedThreadOrigin } from '../../linked-threads/linked-thread-relay'
import { RemoteRuntimeClientError } from '../../../../shared/remote-runtime/remote-runtime-client-error'
import { RuntimeClaudeArtifactOperations } from '../../artifacts/runtime-claude-artifact-operations'

export abstract class RuntimeFederationOperations extends RuntimeClaudeArtifactOperations {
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
}
