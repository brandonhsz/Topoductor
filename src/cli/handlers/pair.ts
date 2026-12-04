import type { CommandHandler } from '../dispatch'
import { printResult } from '../format'
import { RuntimeClientError, type RuntimeRpcSuccess } from '../runtime/types'
import {
  PAIRING_CREATE_OFFER_METHOD,
  type PairingCreateOfferParams,
  type PairingCreateOfferResult
} from '../../shared/remote-runtime/pairing/pairing-create-offer-contract'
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
import { getOptionalStringFlag, getRequiredStringFlag } from '../flags'
import { isRuntimeAccessMode } from '../../shared/remote-runtime/pairing/runtime-access-mode'

export function formatPairingOffer(offer: PairingCreateOfferResult): string {
  if (!offer.available) {
    return `Pairing is unavailable (${offer.reason}). ${offer.guidance}`
  }
  const lines: string[] = []
  if (offer.scope === 'mobile') {
    if (offer.qr) {
      lines.push(offer.qr.trimEnd(), '')
    }
    lines.push('Scan with Topo Mobile (Pair), or paste this link:', offer.pairingUrl)
  } else {
    lines.push(
      'Paste this link in Topo: Settings → Remote Topo Servers → Add Server.',
      offer.pairingUrl
    )
    if (offer.webClientUrl) {
      lines.push('', 'Or open it in a browser:', offer.webClientUrl)
    }
  }
  if (offer.endpoint) {
    lines.push('', `The client will connect to ${offer.endpoint}.`)
  }
  lines.push('Treat the link like a password: it grants access to this Topo.')
  return lines.join('\n')
}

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

export const PAIR_HANDLERS: Record<string, CommandHandler> = {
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
  },
  pair: async ({ client, flags, json }) => {
    const mobile = flags.get('mobile') === true
    if (flags.get('relay') === true && !mobile) {
      throw new RuntimeClientError('invalid_argument', '--relay applies only with --mobile')
    }
    if (flags.get('grant-desktop-control') === true && mobile) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--grant-desktop-control applies only to an access link, not --mobile'
      )
    }
    const access = getOptionalStringFlag(flags, 'access')
    if (access !== undefined && !isRuntimeAccessMode(access)) {
      throw new RuntimeClientError('invalid_argument', '--access must be full or limited')
    }
    if (access !== undefined && mobile) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--access applies only to an access link, not --mobile'
      )
    }
    const params: PairingCreateOfferParams = {
      scope: mobile ? 'mobile' : 'runtime',
      address: getOptionalStringFlag(flags, 'address'),
      relay: flags.get('relay') === true,
      grantDesktopControl: flags.get('grant-desktop-control') === true,
      // Omitted for full so hosts that predate access modes still accept the request.
      ...(access === 'limited' ? { access } : {}),
      rotate: flags.get('rotate') === true
    }
    const response = await client.call<PairingCreateOfferResult>(
      PAIRING_CREATE_OFFER_METHOD,
      params
    )
    printResult(response, json, formatPairingOffer)
    if (!response.result.available) {
      process.exitCode = 1
    }
  }
}
