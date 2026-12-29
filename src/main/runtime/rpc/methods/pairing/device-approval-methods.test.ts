import { describe, expect, it, vi } from 'vitest'
import type { TopoRuntimeService } from '../../../topo-runtime'
import { RpcDispatcher } from '../../dispatcher'
import { noClientBrowserPages } from '../../testing/no-client-browser-pages.test-fixtures'
import { PAIRING_METHODS } from './pairing'

describe('device approval RPC methods', () => {
  function dispatchApproval(
    method: string,
    params: unknown,
    options: NonNullable<Parameters<RpcDispatcher['dispatchStreaming']>[2]>
  ): Promise<Record<string, unknown>> {
    return new Promise((resolve) => {
      const runtime = {
        parts: { browser: noClientBrowserPages, host: { getRuntimeId: () => 'test-runtime' } }
      }
      const dispatcher = new RpcDispatcher({
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Pairing handlers use the supplied contexts; the envelope reads only getRuntimeId and browser routing.
        runtime: runtime as unknown as TopoRuntimeService,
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
