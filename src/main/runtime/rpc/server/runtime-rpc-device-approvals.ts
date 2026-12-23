import type {
  DeviceApprovalDecisionResult,
  DeviceApprovalPolicy,
  DeviceApprovalRequest,
  DeviceApprovalsRpcContext
} from '../../../../shared/remote-runtime/pairing/device-approval-contract'
import {
  readDeviceApprovalPolicy,
  writeDeviceApprovalPolicy
} from './pairing/device-approval-policy-store'
import {
  DeviceApprovalError,
  pendingDeviceApprovals,
  staleUnapprovedDevices
} from './pairing/device-approval'
import { RuntimeRpcShareDispatch } from './runtime-rpc-share-dispatch'
import { admitSocketCaller } from './runtime-rpc-socket-caller-admission'
import { privateFolderRelayRefusal } from '../callers/private-folder-admission'
import type { DeviceEntry } from './pairing/device-entry'
import type { AuthenticatedMobileSocket } from '../mobile/mobile-socket-wiring'
import type { RpcRequest } from '../core'
import type { RpcCallerScope } from '../callers/rpc-caller-scope'

/** Host-side approval of newly paired devices; the dispatch below refuses unapproved ones. */
export class RuntimeRpcDeviceApprovals extends RuntimeRpcShareDispatch {
  /** Narrows or widens what a paired browser lists; its next call already sees the change. */
  setPairedVisibleRepoIds(deviceId: string, repoIds: readonly string[] | undefined): boolean {
    return this.deviceRegistry?.setVisibleRepoIds(deviceId, repoIds) ?? false
  }

  protected override ownerDeviceApprovals(): DeviceApprovalsRpcContext {
    return {
      list: () => this.listDeviceApprovals(),
      decide: (code, decision) => this.decideDeviceApproval(code, decision),
      getPolicy: () => this.getDeviceApprovalPolicy(),
      setPolicy: (policy) => this.setDeviceApprovalPolicy(policy)
    }
  }

  /** Unapproved devices run nothing; limited links and read-only viewers narrow the scope. */
  protected admitDeviceCaller(
    device: DeviceEntry,
    socket: AuthenticatedMobileSocket | undefined,
    request: RpcRequest,
    reply: (response: string) => void
  ): RpcCallerScope | null {
    const transport = socket?.transport
    const admission = admitSocketCaller(
      device,
      this.deviceRegistry?.listDevices(),
      socket?.readOnly,
      request.method,
      transport?.transport === 'direct' && transport.hasUpgradeOrigin === true
    )
    if (admission.refusal) {
      const { code, message, data } = admission.refusal
      reply(JSON.stringify(this.buildError(request.id, code, message, data)))
      return null
    }
    // Before any relay below: a private folder never runs on another host, as a phone or as a view.
    const folderRefusal = privateFolderRelayRefusal(admission.callerScope, request, device, socket)
    if (folderRefusal) {
      reply(JSON.stringify(this.buildError(request.id, 'forbidden', folderRefusal)))
      return null
    }
    return admission.callerScope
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
