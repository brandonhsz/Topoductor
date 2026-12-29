import type {
  TopodManagedCancelStopResult,
  TopodManagedDeployResult,
  TopodManagedForgetResult,
  TopodManagedRecoveryResult,
  TopodManagedRollbackResult,
  TopodManagedRuntimeStatus,
  TopodManagedStopResult
} from '../../remote-runtime/topod-lifecycle/topod-managed-runtime'

export type ManagedServerRpcResults = {
  'managedServer.cancelStop': TopodManagedCancelStopResult
  'managedServer.forget': TopodManagedForgetResult
  'managedServer.recover': TopodManagedRecoveryResult
  'managedServer.rollback': TopodManagedRollbackResult
  'managedServer.status': TopodManagedRuntimeStatus
  'managedServer.stop': TopodManagedStopResult
  'managedServer.update': TopodManagedDeployResult
}
