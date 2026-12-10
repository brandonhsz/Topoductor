import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

/** A host with approval on refuses every request from a newly paired device until it is approved. */
export const DEVICE_APPROVAL_TTL_MS = 10 * 60_000

export const DEVICE_APPROVAL_PENDING_CODE = 'device_approval_pending'
export const DEVICE_APPROVAL_DENIED_CODE = 'device_approval_denied'
export const DEVICE_APPROVAL_EXPIRED_CODE = 'device_approval_expired'

export const DEVICE_APPROVALS_LIST_METHOD = 'pairing.approvals.list'
export const DEVICE_APPROVALS_APPROVE_METHOD = 'pairing.approvals.approve'
export const DEVICE_APPROVALS_DENY_METHOD = 'pairing.approvals.deny'
export const DEVICE_APPROVALS_GET_POLICY_METHOD = 'pairing.approvals.getPolicy'
export const DEVICE_APPROVALS_SET_POLICY_METHOD = 'pairing.approvals.setPolicy'

export const DEVICE_APPROVAL_DECISION_ERROR_CODES = [
  'approval_not_found',
  'approval_expired',
  'approval_denied'
] as const
export type DeviceApprovalDecisionErrorCode = (typeof DEVICE_APPROVAL_DECISION_ERROR_CODES)[number]

// No 0/O, 1/I/L or U, so a code read aloud or retyped cannot be confused.
export const DEVICE_APPROVAL_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'
const CODE_HALF_LENGTH = 4

export type DeviceApprovalState = 'pending' | 'denied' | 'expired'

export type DeviceApprovalRefusal = {
  state: DeviceApprovalState
  approvalCode: string
  expiresAt: number
}

export type DeviceApprovalRequest = {
  deviceId: string
  name: string
  scope: 'mobile' | 'runtime'
  approvalCode: string
  requestedAt: number
  expiresAt: number
}

export type DeviceApprovalPolicy = { requireApproval: boolean }

export const DeviceApprovalCodeParamsSchema = lazyZodSchema(() =>
  z.object({ code: z.string().min(1).max(64) }).strict()
)
export type DeviceApprovalCodeParams = z.infer<typeof DeviceApprovalCodeParamsSchema>

export const DeviceApprovalPolicyParamsSchema = lazyZodSchema(() =>
  z.object({ requireApproval: z.boolean() }).strict()
)

export type DeviceApprovalDecisionResult = { deviceId: string; name: string }

export type DeviceApprovalDecisionOutcome =
  | ({ ok: true } & DeviceApprovalDecisionResult)
  | { ok: false; code: DeviceApprovalDecisionErrorCode }

export function formatDeviceApprovalCode(raw: string): string {
  return `${raw.slice(0, CODE_HALF_LENGTH)}-${raw.slice(CODE_HALF_LENGTH)}`
}

/** Accepts the code however it was typed: any case, with or without the dash or spaces. */
export function normalizeDeviceApprovalCode(input: string): string {
  const compact = input.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return compact.length === CODE_HALF_LENGTH * 2 ? formatDeviceApprovalCode(compact) : compact
}

const REFUSAL_STATES: Record<string, DeviceApprovalState> = {
  [DEVICE_APPROVAL_PENDING_CODE]: 'pending',
  [DEVICE_APPROVAL_DENIED_CODE]: 'denied',
  [DEVICE_APPROVAL_EXPIRED_CODE]: 'expired'
}

const RefusalDataSchema = lazyZodSchema(() =>
  z.object({
    approvalCode: z.string(),
    expiresAt: z.number()
  })
)

/** The host's approval refusal carried by an RPC error, or null for any other error. */
export function readDeviceApprovalRefusal(
  error: { code: string; data?: unknown } | null | undefined
): DeviceApprovalRefusal | null {
  const state = error ? REFUSAL_STATES[error.code] : undefined
  if (!state) {
    return null
  }
  const data = RefusalDataSchema.safeParse(error?.data)
  return data.success
    ? { state, approvalCode: data.data.approvalCode, expiresAt: data.data.expiresAt }
    : { state, approvalCode: '', expiresAt: 0 }
}

export function deviceApprovalRefusalMessage(refusal: DeviceApprovalRefusal): string {
  if (refusal.state === 'denied') {
    return 'The host denied this device. Ask for a new pairing link to try again.'
  }
  if (refusal.state === 'expired') {
    return 'The approval request expired. Ask for a new pairing link to try again.'
  }
  return `Waiting for approval on the host. Check that it shows code ${refusal.approvalCode}.`
}

// Decides who may use this host, so only the host owner's local transport provides it.
export type DeviceApprovalsRpcContext = {
  list(): DeviceApprovalRequest[]
  decide(code: string, decision: 'approve' | 'deny'): DeviceApprovalDecisionResult
  getPolicy(): DeviceApprovalPolicy
  setPolicy(policy: DeviceApprovalPolicy): DeviceApprovalPolicy
}

/** Topo's device-approval slot on the runtime RPC context. */
export type DeviceApprovalsRpcContextSlot = { deviceApprovals?: DeviceApprovalsRpcContext }
