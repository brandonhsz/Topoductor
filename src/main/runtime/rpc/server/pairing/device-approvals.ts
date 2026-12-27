import type {
  DeviceApprovalDecisionResult,
  DeviceApprovalPolicy,
  DeviceApprovalRequest,
  DeviceApprovalsRpcContext
} from '../../../../../shared/remote-runtime/pairing/device-approval-contract'
import { readDeviceApprovalPolicy, writeDeviceApprovalPolicy } from './device-approval-policy-store'
import {
  DeviceApprovalError,
  pendingDeviceApprovals,
  staleUnapprovedDevices
} from './device-approval'
import { admitSocketCaller } from '../runtime-rpc-socket-caller-admission'
import { privateFolderRelayRefusal } from '../../callers/private-folder-admission'
import type { DeviceEntry } from './device-entry'
import type { HostPairingIdentity } from './host-pairing-identity'
import type { PairedDeviceAdmin } from './paired-device-admin'
import type { AuthenticatedMobileSocket } from '../../mobile/mobile-socket-wiring'
import type { RpcRequest } from '../../core'
import type { RpcCallerScope } from '../../callers/rpc-caller-scope'
import type { BuildRpcError } from '../../responses/rpc-response'

type DeviceApprovalsHost = {
  userDataPath: string
  identity: Pick<HostPairingIdentity, 'deviceRegistry'>
  pairedDevices: Pick<PairedDeviceAdmin, 'revokePhone' | 'revokeComputer'>
  buildError: BuildRpcError
}

/** Host-side approval of newly paired devices; the socket dispatch refuses unapproved ones. */
export class DeviceApprovals {
  constructor(private readonly host: DeviceApprovalsHost) {}

  /** Narrows or widens what a paired browser lists; its next call already sees the change. */
  setVisibleRepoIds(deviceId: string, repoIds: readonly string[] | undefined): boolean {
    return this.host.identity.deviceRegistry?.setVisibleRepoIds(deviceId, repoIds) ?? false
  }

  ownerContext(): DeviceApprovalsRpcContext {
    return {
      list: () => this.list(),
      decide: (code, decision) => this.decide(code, decision),
      getPolicy: () => this.getPolicy(),
      setPolicy: (policy) => this.setPolicy(policy)
    }
  }

  /** Unapproved devices run nothing; limited links and read-only viewers narrow the scope. */
  admitCaller(
    device: DeviceEntry,
    socket: AuthenticatedMobileSocket | undefined,
    request: RpcRequest,
    reply: (response: string) => void
  ): RpcCallerScope | null {
    const transport = socket?.transport
    const admission = admitSocketCaller(
      device,
      this.host.identity.deviceRegistry?.listDevices(),
      socket?.readOnly,
      request.method,
      transport?.transport === 'direct' && transport.hasUpgradeOrigin === true
    )
    if (admission.refusal) {
      const { code, message, data } = admission.refusal
      reply(JSON.stringify(this.host.buildError(request.id, code, message, data)))
      return null
    }
    // Before any relay: a private folder never runs on another host, as a phone or as a view.
    const folderRefusal = privateFolderRelayRefusal(admission.callerScope, request, device, socket)
    if (folderRefusal) {
      reply(JSON.stringify(this.host.buildError(request.id, 'forbidden', folderRefusal)))
      return null
    }
    return admission.callerScope
  }

  getPolicy(): DeviceApprovalPolicy {
    return readDeviceApprovalPolicy(this.host.userDataPath)
  }

  setPolicy(policy: DeviceApprovalPolicy): DeviceApprovalPolicy {
    return writeDeviceApprovalPolicy(this.host.userDataPath, policy)
  }

  list(now = Date.now()): DeviceApprovalRequest[] {
    const registry = this.host.identity.deviceRegistry
    if (!registry) {
      return []
    }
    for (const device of staleUnapprovedDevices(registry.listDevices(), now)) {
      if (device.scope === 'mobile') {
        void this.host.pairedDevices.revokePhone(device.deviceId)
      } else {
        this.host.pairedDevices.revokeComputer(device.deviceId)
      }
    }
    return pendingDeviceApprovals(registry.listDevices(), now)
  }

  decide(code: string, decision: 'approve' | 'deny'): DeviceApprovalDecisionResult {
    const registry = this.host.identity.deviceRegistry
    if (!registry) {
      throw new DeviceApprovalError('approval_not_found')
    }
    const device = registry.decideDeviceApproval(code, decision)
    return { deviceId: device.deviceId, name: device.name }
  }
}
