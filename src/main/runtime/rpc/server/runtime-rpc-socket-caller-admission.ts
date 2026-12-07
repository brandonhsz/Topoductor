import { denyRpcMethodForCaller, withReadOnly, type RpcCallerScope } from '../rpc-caller-scope'
import type { DeviceEntry } from './pairing/device-entry'
import { deviceApprovalRefusalError, deviceApprovalRefusalOf } from './pairing/device-approval'
import { pairedCallerScopeOf } from './pairing/runtime-access-lineage'

export function requestDeviceTokenOf(request: object): string | null {
  const token: unknown = Reflect.get(request, 'deviceToken')
  return typeof token === 'string' ? token : null
}

export type SocketCallerAdmission =
  | { callerScope: RpcCallerScope; refusal?: undefined }
  | { refusal: { code: string; message: string; data?: unknown } }

/** Runs before the phone relay, which forwards without local admission. */
export function admitSocketCaller(
  device: DeviceEntry,
  devices: readonly DeviceEntry[] | undefined,
  readOnly: boolean | undefined,
  method: string
): SocketCallerAdmission {
  // An unapproved device proves only that it holds a pairing credential; it may run nothing.
  const approvalRefusal = deviceApprovalRefusalOf(device, Date.now())
  if (approvalRefusal) {
    return { refusal: deviceApprovalRefusalError(approvalRefusal) }
  }
  // Use authenticated scope for dispatcher permissions, never request scope.
  const callerScope = withReadOnly(pairedCallerScopeOf(device, devices), readOnly)
  const readOnlyDenial = callerScope.readOnly
    ? denyRpcMethodForCaller(callerScope, method, undefined)
    : null
  return readOnlyDenial
    ? { refusal: { code: 'forbidden', message: readOnlyDenial } }
    : { callerScope }
}
