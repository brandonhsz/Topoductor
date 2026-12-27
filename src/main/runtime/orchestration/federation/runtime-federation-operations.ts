import type { LinkedThreadOrigin } from '../../linked-threads/linked-thread-relay'
import { RemoteRuntimeClientError } from '../../../../shared/remote-runtime/remote-runtime-client-error'
import type { OrchestrationEnvironmentTransport } from './environment-transport'

export type RuntimeLinkedThreadOriginSurface = {
  /** A server this host is paired with, for relaying a read-only linked thread to a viewer. */
  resolveLinkedThreadOrigin(selector: string): Promise<LinkedThreadOrigin>
}

export function installRuntimeLinkedThreadOriginSurface(
  target: object,
  transport: () => OrchestrationEnvironmentTransport | null | undefined
): void {
  Object.assign(target, {
    resolveLinkedThreadOrigin: async (selector) => {
      const paired = transport()
      if (!paired?.pairedConnection) {
        throw new RemoteRuntimeClientError(
          'remote_runtime_unavailable',
          'This host cannot reach other servers to show their threads.'
        )
      }
      return paired.pairedConnection(selector)
    }
  } satisfies RuntimeLinkedThreadOriginSurface)
}
