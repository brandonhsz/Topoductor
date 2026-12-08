/** Transport stamps proven scope; unstamped calls are local desktop/owner CLI. Non-owner methods require an explicitly granted permission. */
import { MOBILE_RPC_METHOD_ALLOWLIST } from './server/runtime-rpc-mobile-method-allowlist'
import type { RpcMethodPermission, RuntimeDeviceGrant } from './rpc-method-permission'
import { denyLimitedAccessMethod } from './limited-access/limited-access-admission'
import {
  LINKED_THREAD_READ_ONLY_CLIENT_CAPABILITY,
  LINKED_THREAD_READ_ONLY_METHODS
} from '../../../shared/linked-threads/linked-thread-read-only-methods'

/** A limited link acts only inside workspaces created by these pairing rows (see limited-access/). */
export type LimitedPairedAccess = { ownerDeviceIds: readonly string[] }

/** readOnly narrows any scope to LINKED_THREAD_READ_ONLY_METHODS; nothing can widen it again. */
export type RpcCallerScope = (
  | { kind: 'owner' }
  /** Delegated phones inherit at most their paired desktop's scope, which never includes pairing-admin. */
  | { kind: 'mobile'; delegated?: boolean; limited?: LimitedPairedAccess }
  | {
      kind: 'runtime-paired'
      grants: readonly RuntimeDeviceGrant[]
      limited?: LimitedPairedAccess
    }
) & { readOnly?: true }

export const OWNER_RPC_CALLER_SCOPE: RpcCallerScope = { kind: 'owner' }

// Remote UI needs settings/accounts/skills/SSH/updates; workspace already runs host-user commands (rpc-method-permission.ts).
// Desktop control requires pairing-time grant; pairing admin is never granted.
const RUNTIME_PAIRED_STANDARD: ReadonlySet<RpcMethodPermission> = new Set([
  'workspace',
  'settings-write',
  'accounts-admin',
  'skills-admin',
  'host-admin',
  'device-self'
])

/** Latched at authentication: a later capability update must never lift it. */
export function declaresLinkedThreadReadOnly(capabilities: readonly string[]): boolean {
  return capabilities.includes(LINKED_THREAD_READ_ONLY_CLIENT_CAPABILITY)
}

export function withReadOnly(scope: RpcCallerScope, readOnly: boolean | undefined): RpcCallerScope {
  return readOnly ? { ...scope, readOnly: true } : scope
}

/** Mobile checks unknown methods by name because older phones interpret forbidden as unsupported; other callers retain method_not_found. */
export function denyRpcMethodForCaller(
  scope: RpcCallerScope,
  methodName: string,
  permission: RpcMethodPermission | undefined
): string | null {
  if (scope.readOnly && !LINKED_THREAD_READ_ONLY_METHODS.has(methodName)) {
    return `Method '${methodName}' is not available to a read-only viewer; connect to this server to interact.`
  }
  if (scope.kind === 'mobile') {
    if (!MOBILE_RPC_METHOD_ALLOWLIST.has(methodName)) {
      return `Method '${methodName}' is not available to mobile clients`
    }
    if (scope.delegated && permission === 'pairing-admin') {
      return `Method '${methodName}' is not available to a phone connected through a paired desktop`
    }
    return scope.limited ? denyLimitedAccessMethod(methodName, permission) : null
  }
  if (scope.kind === 'owner' || permission === undefined) {
    return null
  }
  if (
    !RUNTIME_PAIRED_STANDARD.has(permission) &&
    !scope.grants.some((grant) => grant === permission)
  ) {
    return `Method '${methodName}' needs the '${permission}' permission, which this paired client was not granted when it paired.`
  }
  return scope.limited ? denyLimitedAccessMethod(methodName, permission) : null
}
