// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { TopoAccountServerStatus } from '../../../shared/topo-account-server-sign-in'

const { callRuntimeRpc } = vi.hoisted(() => ({ callRuntimeRpc: vi.fn() }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc }))

import { useBotHostTopoAccount } from './bot-host-topo-account'
import { emitBotsChangedWindowEvent } from './bots-changed-window-event'

afterEach(() => {
  cleanup()
  callRuntimeRpc.mockReset()
})

const SIGNED_IN: TopoAccountServerStatus = { state: 'signed-in', storage: { kind: 'os-keychain' } }
const SIGNED_OUT: TopoAccountServerStatus = {
  state: 'signed-out',
  storage: { kind: 'os-keychain' }
}

it('does not keep an answer sent before a change that lands during the read', async () => {
  let answerOld = (_status: TopoAccountServerStatus): void => {}
  callRuntimeRpc
    .mockReturnValueOnce(
      new Promise<TopoAccountServerStatus>((resolve) => {
        answerOld = resolve
      })
    )
    .mockResolvedValue(SIGNED_IN)
  const { result } = renderHook(() => useBotHostTopoAccount('runtime:env-mid-read'))

  await act(async () => {
    emitBotsChangedWindowEvent('runtime:env-mid-read')
    answerOld(SIGNED_OUT)
  })

  expect(result.current?.state).toBe('signed-in')
})
