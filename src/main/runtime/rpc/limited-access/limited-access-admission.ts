import type { LimitedPairedAccess } from '../callers/rpc-caller-scope'
import type { RpcMethodPermission } from '../callers/rpc-method-permission'
import { limitedAccessRuleFor } from './limited-access-method-rules'
import {
  createLimitedAccessOwnership,
  LimitedAccessDenied,
  type LimitedAccessRuntime
} from './limited-access-ownership'

/** Synchronous refusal by permission and rule; runs before params are parsed. */
export function denyLimitedAccessMethod(
  methodName: string,
  permission: RpcMethodPermission | undefined
): string | null {
  if (permission === undefined || permission === 'device-self') {
    return null
  }
  const rule = permission === 'workspace' ? limitedAccessRuleFor(methodName) : 'forbidden'
  return rule === undefined || rule === 'forbidden'
    ? `Method '${methodName}' is not available to a link with limited access.`
    : null
}

export type LimitedAccessVerdict = { params: unknown } | { denial: string }

/** Ownership checks and param narrowing for an admitted method, on every call. */
export async function admitLimitedAccessParams(
  runtime: LimitedAccessRuntime,
  limited: LimitedPairedAccess,
  methodName: string,
  params: unknown
): Promise<LimitedAccessVerdict> {
  const rule = limitedAccessRuleFor(methodName)
  if (typeof rule !== 'object') {
    return { params }
  }
  try {
    return { params: await rule.admit(params, createLimitedAccessOwnership(runtime, limited)) }
  } catch (error) {
    if (error instanceof LimitedAccessDenied) {
      return { denial: error.message }
    }
    throw error
  }
}
