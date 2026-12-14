import { describe, expect, it, vi } from 'vitest'
import type { RemotePairingFailure } from '../../../shared/remote-runtime/pairing/remote-pairing-verification'
import { retryWhileAwaitingDeviceApproval } from './device-approval-wait'

const pending: RemotePairingFailure = {
  ok: false,
  kind: 'device-approval-pending',
  message: 'waiting',
  approval: { state: 'pending', approvalCode: 'K7QM-2XFD', expiresAt: 1 }
}

describe('retryWhileAwaitingDeviceApproval', () => {
  it('retries while the host holds the device and returns the result once approved', async () => {
    const attempt = vi
      .fn<() => Promise<{ ok: true } | RemotePairingFailure>>()
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce({ ok: true })
    const onWaiting = vi.fn()
    await expect(
      retryWhileAwaitingDeviceApproval(attempt, {
        onWaiting,
        isCancelled: () => false,
        sleep: () => Promise.resolve()
      })
    ).resolves.toEqual({ ok: true })
    expect(onWaiting).toHaveBeenCalledWith(pending.approval)
    expect(attempt).toHaveBeenCalledTimes(2)
  })

  it('returns a denial as-is and stops when cancelled', async () => {
    const denied: RemotePairingFailure = { ...pending, kind: 'device-approval-denied' }
    await expect(
      retryWhileAwaitingDeviceApproval(() => Promise.resolve(denied), {
        onWaiting: vi.fn(),
        isCancelled: () => false,
        sleep: () => Promise.resolve()
      })
    ).resolves.toBe(denied)

    let cancelled = false
    await expect(
      retryWhileAwaitingDeviceApproval(() => Promise.resolve(pending), {
        onWaiting: () => {
          cancelled = true
        },
        isCancelled: () => cancelled,
        sleep: () => Promise.resolve()
      })
    ).resolves.toBeNull()
  })
})
