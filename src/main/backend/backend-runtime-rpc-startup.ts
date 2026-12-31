import type { BackendCoreHost } from './core-runtime'
import type { TopoRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'

export async function startBackendRuntimeRpc(
  rpc: TopoRuntimeRpcServer,
  onFailure: BackendCoreHost['onRuntimeRpcStartFailure']
): Promise<void> {
  try {
    await rpc.start()
  } catch (error) {
    if (!onFailure) {
      throw error
    }
    const { recordRuntimeRpcStartFailure, runtimeRpcStartFailureDetails } =
      await import('../runtime/rpc/server/runtime-rpc-startup-failure')
    recordRuntimeRpcStartFailure(error)
    onFailure(runtimeRpcStartFailureDetails(error))
  }
}
