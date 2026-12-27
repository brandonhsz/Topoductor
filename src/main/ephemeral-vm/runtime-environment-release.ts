import type { EphemeralVmRuntimeRecord } from '../../shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtimes'
import { removeManagedTopodEnvironment } from '../../shared/remote-runtime/host-store/runtime-environment-managed-topod-store'
import { removeEnvironment } from '../../shared/remote-runtime/host-store/runtime-environment-store'
import { listVmRuntimeEnvironments } from './vm-runtime-environments'

/** Remove destroyed VM servers so managed tunnels stop reconnecting. */
export async function releaseEphemeralVmRuntimeEnvironments(
  userDataPath: string,
  runtime: Pick<EphemeralVmRuntimeRecord, 'runtimeEnvironmentId' | 'sshTargetId'>,
  // Same retirement as a Settings removal, so the host's session partition and transport go too.
  retireRemovedEnvironment: (environmentId: string) => void,
  expectedPairingRevision?: number
): Promise<void> {
  for (const environment of await listVmRuntimeEnvironments(userDataPath, runtime)) {
    const revision = environment.pairingRevision ?? environment.createdAt
    const pinned =
      environment.id === runtime.runtimeEnvironmentId ? expectedPairingRevision : undefined
    if (pinned !== undefined && revision !== pinned) {
      continue
    }
    if (!environment.topodDeployment) {
      await removeEnvironment(userDataPath, environment.id, revision)
      retireRemovedEnvironment(environment.id)
      continue
    }
    const { captureTopodManagedTunnelClose } =
      await import('../managed-server/lifecycle/topod-managed-tunnel')
    const close = captureTopodManagedTunnelClose(environment.id, revision)
    await removeManagedTopodEnvironment(userDataPath, environment.id, revision)
    if (await close()) {
      retireRemovedEnvironment(environment.id)
    }
  }
}
