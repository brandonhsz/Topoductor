import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import type { TopoRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import { DeviceApprovalError } from '../runtime/rpc/server/pairing/device-approval'
import type { DeviceApprovalDecisionOutcome } from '../../shared/remote-runtime/pairing/device-approval-contract'
import {
  parseRuntimeAccessMode,
  type RuntimeAccessMode
} from '../../shared/remote-runtime/pairing/runtime-access-mode'

/** Host-owner controls over paired links: access mode and approval of newly paired devices. */
export function registerMobileDeviceApprovalHandlers(
  rpcServer: TopoRuntimeRpcServer,
  ipc: IpcHandleRegistrar
): void {
  ipc.handle(
    'mobile:setRuntimeAccess',
    (_event, args: { deviceId: string; access: RuntimeAccessMode }) => {
      const updated = rpcServer
        .getDeviceRegistry()
        ?.setRuntimeAccess(String(args.deviceId), parseRuntimeAccessMode(args.access))
      return { updated: updated !== null && updated !== undefined }
    }
  )

  ipc.handle('mobile:listDeviceApprovals', () => ({
    requests: rpcServer.deviceApprovals.list()
  }))

  ipc.handle(
    'mobile:decideDeviceApproval',
    (
      _event,
      args: { code: string; decision: 'approve' | 'deny' }
    ): DeviceApprovalDecisionOutcome => {
      try {
        return {
          ok: true,
          ...rpcServer.deviceApprovals.decide(
            String(args.code),
            args.decision === 'approve' ? 'approve' : 'deny'
          )
        }
      } catch (error) {
        if (error instanceof DeviceApprovalError) {
          return { ok: false, code: error.code }
        }
        throw error
      }
    }
  )

  ipc.handle('mobile:getDeviceApprovalPolicy', () => rpcServer.deviceApprovals.getPolicy())

  ipc.handle('mobile:setDeviceApprovalPolicy', (_event, args: { requireApproval: boolean }) =>
    rpcServer.deviceApprovals.setPolicy({ requireApproval: args.requireApproval === true })
  )
}
