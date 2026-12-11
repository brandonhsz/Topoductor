import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { holdConnectedHostClient } from './connected-host-client-hold'

function fakeSource() {
  const client = {} as RpcClient
  let state: ConnectionState = 'connecting'
  let listed = false
  const listeners = new Set<(state: ConnectionState) => void>()
  return {
    client,
    connect: () => {
      state = 'connected'
      listed = true
      for (const listener of listeners) {
        listener(state)
      }
    },
    listenerCount: () => listeners.size,
    source: {
      acquire: vi.fn(() => null),
      release: vi.fn(),
      getKnownState: () => state,
      getAllClients: () => (listed ? [{ hostId: 'mac', client }] : []),
      subscribeHostState: (_hostId: string, listener: (state: ConnectionState) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
    }
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('holdConnectedHostClient', () => {
  it('answers the client once the host connects, and releases it on release', async () => {
    const fake = fakeSource()
    const held = holdConnectedHostClient(fake.source, 'mac', 1000)
    expect(fake.source.acquire).toHaveBeenCalledOnce()
    fake.connect()
    await expect(held.client).resolves.toBe(fake.client)
    expect(fake.listenerCount()).toBe(0)
    held.release()
    expect(fake.source.release).toHaveBeenCalledOnce()
  })

  it('answers null when the host does not connect in time', async () => {
    vi.useFakeTimers()
    const fake = fakeSource()
    const held = holdConnectedHostClient(fake.source, 'mac', 1000)
    vi.advanceTimersByTime(1000)
    await expect(held.client).resolves.toBeNull()
    expect(fake.listenerCount()).toBe(0)
  })
})
