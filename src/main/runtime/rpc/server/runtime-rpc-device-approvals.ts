import type {
  DeviceApprovalDecisionResult,
  DeviceApprovalPolicy,
  DeviceApprovalRequest
} from '../../../../shared/remote-runtime/pairing/device-approval-contract'
import type { DeviceApprovalsRpcContext } from '../core'
import {
  readDeviceApprovalPolicy,
  writeDeviceApprovalPolicy
} from './pairing/device-approval-policy-store'
import {
  DeviceApprovalError,
  pendingDeviceApprovals,
  staleUnapprovedDevices
} from './pairing/device-approval'
import { RuntimeRpcMobileDevices } from './runtime-rpc-mobile-devices'

/** Host-side approval of newly paired devices; the dispatch below refuses unapproved ones. */
export class RuntimeRpcDeviceApprovals extends RuntimeRpcMobileDevices {
  protected override ownerDeviceApprovals(): DeviceApprovalsRpcContext {
    return {
      list: () => this.listDeviceApprovals(),
      decide: (code, decision) => this.decideDeviceApproval(code, decision),
      getPolicy: () => this.getDeviceApprovalPolicy(),
      setPolicy: (policy) => this.setDeviceApprovalPolicy(policy)
    }
  }

  getDeviceApprovalPolicy(): DeviceApprovalPolicy {
    return readDeviceApprovalPolicy(this.userDataPath)
  }

  setDeviceApprovalPolicy(policy: DeviceApprovalPolicy): DeviceApprovalPolicy {
    return writeDeviceApprovalPolicy(this.userDataPath, policy)
  }

  listDeviceApprovals(now = Date.now()): DeviceApprovalRequest[] {
    const registry = this.deviceRegistry
    if (!registry) {
      return []
    }
    const stale = staleUnapprovedDevices(registry.listDevices(), now)
    for (const device of stale) {
      if (device.scope === 'mobile') {
        void this.revokeMobileDevice(device.deviceId)
      } else {
        this.revokeRuntimeAccess(device.deviceId)
      }
    }
    return pendingDeviceApprovals(registry.listDevices(), now)
  }

  decideDeviceApproval(code: string, decision: 'approve' | 'deny'): DeviceApprovalDecisionResult {
    const registry = this.deviceRegistry
    if (!registry) {
      throw new DeviceApprovalError('approval_not_found')
    }
    const device = registry.decideDeviceApproval(code, decision)
    return { deviceId: device.deviceId, name: device.name }
  }
}
