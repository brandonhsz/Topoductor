import { describe, expect, it, vi } from 'vitest'
import { encodePairingOffer } from '../../../shared/remote-runtime/pairing/pairing'
import { RemoteRuntimeClientError } from '../../../shared/remote-runtime/remote-runtime-client-error'
import { probeCliPairingCode } from './environment-pairing-exchange'

const pairingCode = encodePairingOffer({
  v: 2,
  endpoint: 'ws://192.168.1.10:6768',
  deviceToken: 'link-token',
  publicKeyB64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
})

describe('probeCliPairingCode', () => {
  it('probes nothing when the host is unreachable or the code is invalid', async () => {
    const send = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'))
    await expect(probeCliPairingCode(pairingCode, send)).resolves.toBeNull()
    await expect(probeCliPairingCode('not a code', send)).resolves.toBeNull()
    expect(send).toHaveBeenCalledOnce()
  })

  it('refuses to save a code the host rejects, such as one another device already used', async () => {
    for (const send of [
      vi
        .fn()
        .mockRejectedValue(
          new RemoteRuntimeClientError('unauthorized', 'rejected', { pairingStage: 'access-grant' })
        ),
      vi.fn().mockResolvedValue({ ok: false, error: { code: 'unauthorized', message: 'no' } })
    ]) {
      await expect(probeCliPairingCode(pairingCode, send)).rejects.toMatchObject({
        code: 'unauthorized'
      })
    }
  })

  it('waits while the host holds this device for approval, then continues', async () => {
    const pending = {
      ok: false,
      error: {
        code: 'device_approval_pending',
        message: 'waiting',
        data: { approvalCode: 'K7QM-2XFD', expiresAt: 1 }
      }
    }
    const send = vi
      .fn()
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce({ ok: true, result: { capabilities: [], runtimeId: 'runtime-1' } })
    const onWaiting = vi.fn()
    await expect(
      probeCliPairingCode(pairingCode, send, { pollMs: 0, onWaiting })
    ).resolves.toMatchObject({ runtimeId: 'runtime-1', capabilities: [] })
    expect(send).toHaveBeenCalledTimes(3)
    expect(onWaiting).toHaveBeenCalledOnce()
    expect(onWaiting.mock.calls[0]![0]).toContain('topo pair approve K7QM-2XFD')
  })

  it('stops with the host’s verdict when the device is denied', async () => {
    const send = vi.fn().mockResolvedValue({
      ok: false,
      error: {
        code: 'device_approval_denied',
        message: 'denied',
        data: { approvalCode: 'K7QM-2XFD', expiresAt: 1 }
      }
    })
    await expect(
      probeCliPairingCode(pairingCode, send, { pollMs: 0, onWaiting: vi.fn() })
    ).rejects.toMatchObject({ code: 'device_approval_denied' })
  })
})
