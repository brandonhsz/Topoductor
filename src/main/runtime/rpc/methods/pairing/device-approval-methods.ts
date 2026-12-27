import {
  DEVICE_APPROVALS_APPROVE_METHOD,
  DEVICE_APPROVALS_DENY_METHOD,
  DEVICE_APPROVALS_GET_POLICY_METHOD,
  DEVICE_APPROVALS_LIST_METHOD,
  DEVICE_APPROVALS_SET_POLICY_METHOD,
  DeviceApprovalCodeParamsSchema,
  DeviceApprovalPolicyParamsSchema,
  type DeviceApprovalsRpcContext
} from '../../../../../shared/remote-runtime/pairing/device-approval-contract'
import { defineMethod, type RpcContext } from '../../core'

// Only this host's owner transport gets the context; paired clients never hold pairing-admin.
function deviceApprovalsOf(ctx: RpcContext): DeviceApprovalsRpcContext {
  if (!ctx.deviceApprovals) {
    throw new Error('pairing_context_unavailable')
  }
  return ctx.deviceApprovals
}

export const DEVICE_APPROVAL_METHODS = [
  defineMethod({
    name: DEVICE_APPROVALS_LIST_METHOD,
    permission: 'pairing-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: null,
    handler: (_params, ctx) => ({ requests: deviceApprovalsOf(ctx).list() })
  }),
  defineMethod({
    name: DEVICE_APPROVALS_APPROVE_METHOD,
    permission: 'pairing-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: DeviceApprovalCodeParamsSchema,
    handler: (params, ctx) => deviceApprovalsOf(ctx).decide(params.code, 'approve')
  }),
  defineMethod({
    name: DEVICE_APPROVALS_DENY_METHOD,
    permission: 'pairing-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: DeviceApprovalCodeParamsSchema,
    handler: (params, ctx) => deviceApprovalsOf(ctx).decide(params.code, 'deny')
  }),
  defineMethod({
    name: DEVICE_APPROVALS_GET_POLICY_METHOD,
    permission: 'pairing-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: null,
    handler: (_params, ctx) => deviceApprovalsOf(ctx).getPolicy()
  }),
  defineMethod({
    name: DEVICE_APPROVALS_SET_POLICY_METHOD,
    permission: 'pairing-admin',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: DeviceApprovalPolicyParamsSchema,
    handler: (params, ctx) => deviceApprovalsOf(ctx).setPolicy(params)
  })
] as const
