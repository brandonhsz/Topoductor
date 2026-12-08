import type { CommandHandler } from '../dispatch/dispatch'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import type { RuntimeRpcSuccess } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import {
  DEVICE_APPROVALS_APPROVE_METHOD,
  DEVICE_APPROVALS_DENY_METHOD,
  DEVICE_APPROVALS_GET_POLICY_METHOD,
  DEVICE_APPROVALS_LIST_METHOD,
  DEVICE_APPROVALS_SET_POLICY_METHOD,
  type DeviceApprovalDecisionResult,
  type DeviceApprovalPolicy,
  type DeviceApprovalRequest
} from '../../shared/remote-runtime/pairing/device-approval-contract'

export function formatDeviceApprovalRequests(
  result: { requests: DeviceApprovalRequest[] },
  now = Date.now()
): string {
  if (result.requests.length === 0) {
    return 'No devices are waiting for approval.'
  }
  return [
    'Devices waiting for approval (check the code matches the one the device shows):',
    ...result.requests.map((request) => {
      const minutes = Math.max(0, Math.ceil((request.expiresAt - now) / 60_000))
      const kind = request.scope === 'mobile' ? 'phone' : 'Topo client'
      return `  ${request.approvalCode}  ${request.name || kind} (${kind}, expires in ${minutes} min)`
    }),
    '',
    'Approve with `topo pair approve <code>` or deny with `topo pair deny <code>`.'
  ].join('\n')
}

function formatDeviceApprovalPolicy(policy: DeviceApprovalPolicy): string {
  return policy.requireApproval
    ? 'New devices need approval on this host before they get access.'
    : 'New devices get access as soon as they redeem a pairing link.'
}

const DECISION_REFUSALS: Record<string, string> = {
  approval_not_found: 'No device is waiting with that code. Run `topo pair requests` to see them.',
  approval_expired: 'That request expired. The device needs a new pairing link.',
  approval_denied: 'That device was already denied. It needs a new pairing link.'
}

async function decideDeviceApproval(
  call: () => Promise<RuntimeRpcSuccess<DeviceApprovalDecisionResult>>
): Promise<RuntimeRpcSuccess<DeviceApprovalDecisionResult>> {
  try {
    return await call()
  } catch (error) {
    const refusal = error instanceof RuntimeClientError ? DECISION_REFUSALS[error.code] : undefined
    throw refusal && error instanceof RuntimeClientError
      ? new RuntimeClientError(error.code, refusal)
      : error
  }
}

function parseApprovalSwitch(value: string): boolean {
  if (value === 'on' || value === 'true') {
    return true
  }
  if (value === 'off' || value === 'false') {
    return false
  }
  throw new RuntimeClientError('invalid_argument', 'Use `on` or `off`')
}

/** Host-owner approval of newly paired devices (`topo pair require-approval on`). */
export const PAIR_APPROVAL_HANDLERS: Record<string, CommandHandler> = {
  'pair requests': async ({ client, json }) => {
    const response = await client.call<{ requests: DeviceApprovalRequest[] }>(
      DEVICE_APPROVALS_LIST_METHOD
    )
    printResult(response, json, (result) => formatDeviceApprovalRequests(result))
  },
  'pair approve': async ({ client, flags, json }) => {
    const code = getRequiredStringFlag(flags, 'code')
    const response = await decideDeviceApproval(() =>
      client.call<DeviceApprovalDecisionResult>(DEVICE_APPROVALS_APPROVE_METHOD, { code })
    )
    printResult(response, json, (result) => `Approved ${result.name || result.deviceId}.`)
  },
  'pair deny': async ({ client, flags, json }) => {
    const code = getRequiredStringFlag(flags, 'code')
    const response = await decideDeviceApproval(() =>
      client.call<DeviceApprovalDecisionResult>(DEVICE_APPROVALS_DENY_METHOD, { code })
    )
    printResult(response, json, (result) => `Denied ${result.name || result.deviceId}.`)
  },
  'pair require-approval': async ({ client, flags, json }) => {
    const state = getOptionalStringFlag(flags, 'state')
    const response =
      state === undefined
        ? await client.call<DeviceApprovalPolicy>(DEVICE_APPROVALS_GET_POLICY_METHOD)
        : await client.call<DeviceApprovalPolicy>(DEVICE_APPROVALS_SET_POLICY_METHOD, {
            requireApproval: parseApprovalSwitch(state)
          })
    printResult(response, json, formatDeviceApprovalPolicy)
  }
}
