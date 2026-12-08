import type { DeviceApprovalRefusal } from '../../../shared/remote-runtime/pairing/device-approval-contract'
import type { RemotePairingFailure } from '../../../shared/remote-runtime/pairing/remote-pairing-verification'

export const DEVICE_APPROVAL_POLL_MS = 3_000

function pendingApprovalOf(
  result: { ok: boolean } | RemotePairingFailure
): DeviceApprovalRefusal | null {
  return 'kind' in result && result.kind === 'device-approval-pending'
    ? (result.approval ?? null)
    : null
}

/**
 * Repeats a pairing attempt while the host holds this device for approval, so pairing continues
 * on its own once approved. Null when cancelled; otherwise the first non-waiting result.
 */
export async function retryWhileAwaitingDeviceApproval<T extends { ok: boolean }>(
  attempt: () => Promise<T | RemotePairingFailure>,
  options: {
    onWaiting: (approval: DeviceApprovalRefusal) => void
    isCancelled: () => boolean
    pollMs?: number
    sleep?: (ms: number) => Promise<void>
  }
): Promise<T | RemotePairingFailure | null> {
  const sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  for (;;) {
    const result = await attempt()
    if (options.isCancelled()) {
      return null
    }
    const approval = pendingApprovalOf(result)
    if (!approval) {
      return result
    }
    options.onWaiting(approval)
    await sleep(options.pollMs ?? DEVICE_APPROVAL_POLL_MS)
    if (options.isCancelled()) {
      return null
    }
  }
}
