import { describe, expect, it, vi } from 'vitest'
import type { TopoRuntimeService } from '../../../topo-runtime'
import { RpcDispatcher } from '../../dispatcher'
import { PAIRING_METHODS } from './pairing'

function dispatchPairing(
  method: string,
  params: unknown,
  pairing: NonNullable<Parameters<RpcDispatcher['dispatchStreaming']>[2]>['pairing']
): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const runtime = { getRuntimeId: () => 'test-runtime' }
    const dispatcher = new RpcDispatcher({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Pairing handlers use the supplied pairing context; the envelope reads only getRuntimeId.
      runtime: runtime as TopoRuntimeService,
      methods: PAIRING_METHODS
    })
    void dispatcher.dispatchStreaming(
      { id: 'request-1', authToken: '', method, params },
      (response) => resolve(JSON.parse(response) as Record<string, unknown>),
      { pairing }
    )
  })
}

describe('pairing RPC methods', () => {
  it('rejects caller-selected identity and authorization metadata', async () => {
    const pairing = { getEndpoints: vi.fn(), provisionRelay: vi.fn() }

    for (const injected of [
      { relayDeviceId: 'attacker-device' },
      { authorization: { mode: 'relay-basis', basisConnId: 'attacker-basis' } },
      { directAuthId: 'attacker-direct' },
      { acceptedCredentialVersion: 99 }
    ]) {
      await expect(
        dispatchPairing(
          'pairing.provisionRelay',
          { reqId: 'install-1', newResumeTokenHash: 'A'.repeat(43), ...injected },
          pairing
        )
      ).resolves.toMatchObject({ ok: false, error: { code: 'invalid_argument' } })
    }
    await expect(
      dispatchPairing(
        'pairing.getEndpoints',
        { installReqId: 'status-1', basisConnId: 'injected' },
        pairing
      )
    ).resolves.toMatchObject({ ok: false, error: { code: 'invalid_argument' } })
    expect(pairing.provisionRelay).not.toHaveBeenCalled()
    expect(pairing.getEndpoints).not.toHaveBeenCalled()
  })
})

describe('device approval RPC methods', () => {
  function dispatchApproval(
    method: string,
    params: unknown,
    options: NonNullable<Parameters<RpcDispatcher['dispatchStreaming']>[2]>
  ): Promise<Record<string, unknown>> {
    return new Promise((resolve) => {
      const runtime = { getRuntimeId: () => 'test-runtime' }
      const dispatcher = new RpcDispatcher({
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Pairing handlers use the supplied contexts; the envelope reads only getRuntimeId.
        runtime: runtime as TopoRuntimeService,
        methods: PAIRING_METHODS
      })
      void dispatcher.dispatchStreaming(
        { id: 'request-1', authToken: '', method, params },
        (response) => resolve(JSON.parse(response) as Record<string, unknown>),
        options
      )
    })
  }

  it('lets the host owner decide and refuses paired clients and phones', async () => {
    const deviceApprovals = {
      list: vi.fn(() => []),
      decide: vi.fn(() => ({ deviceId: 'device-1', name: 'Laptop' })),
      getPolicy: vi.fn(() => ({ requireApproval: true })),
      setPolicy: vi.fn((policy: { requireApproval: boolean }) => policy)
    }
    await expect(
      dispatchApproval(
        'pairing.approvals.approve',
        { code: 'K7QM-2XFD' },
        { callerScope: { kind: 'owner' }, deviceApprovals }
      )
    ).resolves.toMatchObject({ ok: true, result: { deviceId: 'device-1' } })
    expect(deviceApprovals.decide).toHaveBeenCalledWith('K7QM-2XFD', 'approve')

    for (const callerScope of [
      { kind: 'runtime-paired' as const, grants: ['desktop-control' as const] },
      { kind: 'mobile' as const }
    ]) {
      const refused = await dispatchApproval(
        'pairing.approvals.deny',
        { code: 'K7QM-2XFD' },
        { callerScope, deviceApprovals }
      )
      expect(refused.ok).toBe(false)
    }
    expect(deviceApprovals.decide).toHaveBeenCalledTimes(1)
  })
})
