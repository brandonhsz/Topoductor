import { useCallback, useRef, useState } from 'react'
import { retryWhileAwaitingDeviceApproval } from '@/lib/device-approval-wait'
import type { RemotePairingFailure } from '../../../../shared/remote-runtime/pairing/remote-pairing-verification'

/** Retries a pairing while the other host holds this device for approval; `stop` abandons the wait. */
export function useDeviceApprovalWait(): {
  approvalCode: string | null
  stop: () => void
  run: <T extends { ok: boolean }>(
    attempt: () => Promise<T | RemotePairingFailure>
  ) => Promise<T | RemotePairingFailure | null>
} {
  const [approvalCode, setApprovalCode] = useState<string | null>(null)
  const generation = useRef(0)
  const stop = useCallback(() => {
    generation.current += 1
    setApprovalCode(null)
  }, [])
  const run = useCallback(
    async <T extends { ok: boolean }>(attempt: () => Promise<T | RemotePairingFailure>) => {
      const current = ++generation.current
      const result = await retryWhileAwaitingDeviceApproval(attempt, {
        isCancelled: () => current !== generation.current,
        onWaiting: (approval) => setApprovalCode(approval.approvalCode)
      })
      if (result) {
        setApprovalCode(null)
      }
      return result
    },
    []
  )
  return { approvalCode, stop, run }
}
