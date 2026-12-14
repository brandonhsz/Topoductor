import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearRuntimeCompatibilityCache,
  markRuntimeEnvironmentCompatible
} from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { getNativeChatSessionTransport } from './native-chat-session-transport'

const runtimeEnvironmentsSubscribe = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  clearRuntimeCompatibilityCache()
  delete (globalThis as { __TOPO_WEB_CLIENT__?: boolean }).__TOPO_WEB_CLIENT__
  vi.stubGlobal('window', {
    location: { pathname: '/index.html' },
    api: {
      nativeChat: { readSession: vi.fn(), subscribe: vi.fn() },
      runtimeEnvironments: { call: vi.fn(), subscribe: runtimeEnvironmentsSubscribe }
    }
  })
})

describe('linked thread routing', () => {
  const route = {
    relayEnvironmentId: 'env-relay',
    relayName: 'office-server',
    originEnvironmentId: 'env-origin',
    originName: 'build-box'
  }

  it('subscribes through the relay with a read-only hop to the origin', async () => {
    markRuntimeEnvironmentCompatible('env-relay')
    runtimeEnvironmentsSubscribe.mockResolvedValue({ unsubscribe: vi.fn(), sendBinary: vi.fn() })
    const stop = getNativeChatSessionTransport(null, route).subscribe(
      { subscriptionId: 's-1', agent: 'claude', sessionId: 'sess-1' },
      () => {}
    )
    await vi.waitFor(() => expect(runtimeEnvironmentsSubscribe).toHaveBeenCalledTimes(1))
    const [args] = runtimeEnvironmentsSubscribe.mock.calls[0]!
    expect(args).toMatchObject({
      selector: 'env-relay',
      method: 'linkedThread.subscribe',
      params: {
        originEnvironmentId: 'env-origin',
        method: 'nativeChat.subscribe',
        params: { subscriptionId: 's-1', agent: 'claude', sessionId: 'sess-1' }
      }
    })
    stop()
  })
})
