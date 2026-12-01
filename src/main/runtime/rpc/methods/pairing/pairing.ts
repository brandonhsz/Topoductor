import { defineMethod } from '../../core'
import {
  DELEGATED_MOBILE_DEVICE_SYNC_METHOD,
  DelegatedMobileDeviceSyncParamsSchema
} from '../../../../../shared/delegated-mobile-device-contract'
import {
  TOPOD_DECLARE_CLIENT_METHOD,
  TOPOD_PEER_DESKTOPS_METHOD,
  TopodDeclareClientParamsSchema,
  TopodPeerDesktopsParamsSchema
} from '../../../../../shared/topod-peer-desktops-contract'
import { RegisterDeviceKeyParamsSchema } from '../../../../../shared/remote-runtime/pairing/device-key-registration-contract'
import { REGISTER_DEVICE_KEY_METHOD } from '../../../../../shared/remote-runtime/pairing/device-key-capability'
import { EXCHANGE_PAIRING_TICKET_METHOD } from '../../../../../shared/remote-runtime/pairing/ticket-exchange-capability'
import { ExchangePairingTicketParamsSchema } from '../../../../../shared/remote-runtime/pairing/ticket-exchange-contract'
import {
  PairingGetEndpointsParamsSchema,
  PairingProvisionRelayParamsSchema
} from '../../../../../shared/remote-runtime/relay/mobile-relay-credential-contract'
import {
  PAIRING_CREATE_OFFER_METHOD,
  PairingCreateOfferParamsSchema
} from '../../../../../shared/remote-runtime/pairing/pairing-create-offer-contract'
import {
  DEVICE_APPROVALS_APPROVE_METHOD,
  DEVICE_APPROVALS_DENY_METHOD,
  DEVICE_APPROVALS_GET_POLICY_METHOD,
  DEVICE_APPROVALS_LIST_METHOD,
  DEVICE_APPROVALS_SET_POLICY_METHOD,
  DeviceApprovalCodeParamsSchema,
  DeviceApprovalPolicyParamsSchema
} from '../../../../../shared/remote-runtime/pairing/device-approval-contract'
import type { DeviceApprovalsRpcContext, RpcContext } from '../../core'

// Only this host's owner transport gets the context; paired clients never hold pairing-admin.
function deviceApprovalsOf(ctx: RpcContext): DeviceApprovalsRpcContext {
  if (!ctx.deviceApprovals) {
    throw new Error('pairing_context_unavailable')
  }
  return ctx.deviceApprovals
}

export const PAIRING_METHODS = [
  defineMethod({
    name: DEVICE_APPROVALS_LIST_METHOD,
    permission: 'pairing-admin',
    params: null,
    handler: (_params, ctx) => ({ requests: deviceApprovalsOf(ctx).list() })
  }),
  defineMethod({
    name: DEVICE_APPROVALS_APPROVE_METHOD,
    permission: 'pairing-admin',
    params: DeviceApprovalCodeParamsSchema,
    handler: (params, ctx) => deviceApprovalsOf(ctx).decide(params.code, 'approve')
  }),
  defineMethod({
    name: DEVICE_APPROVALS_DENY_METHOD,
    permission: 'pairing-admin',
    params: DeviceApprovalCodeParamsSchema,
    handler: (params, ctx) => deviceApprovalsOf(ctx).decide(params.code, 'deny')
  }),
  defineMethod({
    name: DEVICE_APPROVALS_GET_POLICY_METHOD,
    permission: 'pairing-admin',
    params: null,
    handler: (_params, ctx) => deviceApprovalsOf(ctx).getPolicy()
  }),
  defineMethod({
    name: DEVICE_APPROVALS_SET_POLICY_METHOD,
    permission: 'pairing-admin',
    params: DeviceApprovalPolicyParamsSchema,
    handler: (params, ctx) => deviceApprovalsOf(ctx).setPolicy(params)
  }),
  defineMethod({
    name: PAIRING_CREATE_OFFER_METHOD,
    // Only this host's owner CLI gets the context; paired clients and phones never hold pairing-admin.
    permission: 'pairing-admin',
    params: PairingCreateOfferParamsSchema,
    handler: async (params, ctx) => {
      if (!ctx.pairingOffers) {
        throw new Error('pairing_context_unavailable')
      }
      return await ctx.pairingOffers.create(params)
    }
  }),
  defineMethod({
    name: 'pairing.getEndpoints',
    permission: 'pairing-admin',
    params: PairingGetEndpointsParamsSchema,
    handler: async (params, ctx) => {
      if (!ctx.pairing) {
        throw new Error('pairing_context_unavailable')
      }
      return await ctx.pairing.getEndpoints(params)
    }
  }),
  defineMethod({
    name: 'pairing.provisionRelay',
    permission: 'pairing-admin',
    params: PairingProvisionRelayParamsSchema,
    handler: async (params, ctx) => {
      if (!ctx.pairing) {
        throw new Error('pairing_context_unavailable')
      }
      return await ctx.pairing.provisionRelay(params)
    }
  }),
  defineMethod({
    name: REGISTER_DEVICE_KEY_METHOD,
    permission: 'device-self',
    params: RegisterDeviceKeyParamsSchema,
    handler: (params, ctx) => {
      if (!ctx.deviceSelf) {
        throw new Error('device_key_registration_unavailable')
      }
      return ctx.deviceSelf.registerDeviceKey(params)
    }
  }),
  defineMethod({
    name: EXCHANGE_PAIRING_TICKET_METHOD,
    permission: 'device-self',
    params: ExchangePairingTicketParamsSchema,
    handler: (params, ctx) => {
      if (!ctx.deviceSelf) {
        throw new Error('pairing_ticket_exchange_unavailable')
      }
      return ctx.deviceSelf.exchangePairingTicket(params)
    }
  }),
  defineMethod({
    name: TOPOD_PEER_DESKTOPS_METHOD,
    // Paired desktops lack pairing-admin; they learn only other desktops' names, never credentials.
    permission: 'workspace',
    params: TopodPeerDesktopsParamsSchema,
    handler: (params, ctx) => {
      if (!ctx.peerDesktops) {
        throw new Error('runtime_device_required')
      }
      return ctx.peerDesktops.list(params.clientInstanceId)
    }
  }),
  defineMethod({
    name: TOPOD_DECLARE_CLIENT_METHOD,
    permission: 'workspace',
    params: TopodDeclareClientParamsSchema,
    handler: (params, ctx) => {
      if (!ctx.peerDesktops) {
        throw new Error('runtime_device_required')
      }
      ctx.peerDesktops.declare(params.clientInstanceId)
      return {}
    }
  }),
  defineMethod({
    name: DELEGATED_MOBILE_DEVICE_SYNC_METHOD,
    // Paired desktops lack pairing-admin but must manage their children within rpc-caller-scope.
    permission: 'workspace',
    params: DelegatedMobileDeviceSyncParamsSchema,
    handler: (params, ctx) => {
      if (!ctx.delegatedMobileDevices) {
        throw new Error('runtime_device_required')
      }
      return ctx.delegatedMobileDevices.sync(params.phones)
    }
  })
]
