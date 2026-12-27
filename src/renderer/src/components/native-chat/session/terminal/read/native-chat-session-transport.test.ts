import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatSubscriptionFrame } from '../../../../../../../preload/api/native-chat/native-chat-api'
import type { NativeChatMessage } from '../../../../../../../shared/native-chat/native-chat-types'
import {
  clearRuntimeCompatibilityCache,
  markRuntimeEnvironmentCompatible
} from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { getNativeChatSessionTransport } from './native-chat-session-transport'

type SubscribeArgs = Parameters<typeof window.api.nativeChat.subscribe>[0]
type FrameListener = (frame: NativeChatSubscriptionFrame) => void

function makeMessage(id: string): NativeChatMessage {
  return {
    id,
    role: 'assistant',
    blocks: [{ type: 'text', text: id }],
    timestamp: 1,
    source: 'transcript'
  }
}

describe('desktop native-chat session transport backend restart', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reopens with a fresh subscriptionId without waking WSL, ignores stale frames, and stops after teardown', () => {
    const opened: { args: SubscribeArgs; emit: FrameListener; unsubscribed: boolean }[] = []
    let readyListener: ((incarnation: string) => void) | null = null
    const fireBackendReady = (incarnation: string): void => {
      readyListener?.(incarnation)
    }
    const stopReadyBridge = vi.fn(() => {
      readyListener = null
    })

    vi.stubGlobal('window', {
      location: { pathname: '/index.html' },
      api: {
        nativeChat: {
          readSession: vi.fn(),
          subscribe: vi.fn((args: SubscribeArgs, onFrame: FrameListener) => {
            const entry = { args, emit: onFrame, unsubscribed: false }
            opened.push(entry)
            return () => {
              entry.unsubscribed = true
            }
          })
        },
        agentStatus: {
          onBackendReady: vi.fn((cb: (incarnation: string) => void) => {
            readyListener = cb
            return stopReadyBridge
          })
        }
      }
    })

    const frames: NativeChatSubscriptionFrame[] = []
    const transport = getNativeChatSessionTransport(null)
    const unsubscribe = transport.subscribe(
      { subscriptionId: 'sub-1', agent: 'claude', sessionId: 'sess-1', wakeWslDistro: true },
      (frame) => frames.push(frame)
    )

    expect(opened).toHaveLength(1)
    expect(opened[0]!.args).toMatchObject({ subscriptionId: 'sub-1', wakeWslDistro: true })

    fireBackendReady('inc-2')
    expect(opened).toHaveLength(2)
    expect(opened[0]!.unsubscribed).toBe(true)
    expect(opened[1]!.args).toMatchObject({ subscriptionId: 'sub-1:r1', wakeWslDistro: false })

    // A late frame from the retired stream must be dropped; only the fresh snapshot arrives.
    opened[0]!.emit({ type: 'appended', messages: [makeMessage('stale')] })
    opened[1]!.emit({ type: 'snapshot', messages: [makeMessage('fresh')], hasMore: false })
    expect(frames).toEqual([{ type: 'snapshot', messages: [makeMessage('fresh')], hasMore: false }])

    unsubscribe()
    expect(opened[1]!.unsubscribed).toBe(true)
    expect(stopReadyBridge).toHaveBeenCalledTimes(1)
    expect(readyListener).toBeNull()
  })
})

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
