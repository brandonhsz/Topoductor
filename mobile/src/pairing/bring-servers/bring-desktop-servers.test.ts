import { describe, expect, it, vi } from 'vitest'
import { bringDesktopServers, type BringServersDependencies } from './bring-desktop-servers'
import type { ServerToBring } from './desktop-servers-to-bring'

const mini: ServerToBring = { hostId: 'runtime:mini', label: 'Topoductor' }
const vm: ServerToBring = { hostId: 'runtime:vm', label: 'VM' }
const box: ServerToBring = { hostId: 'runtime:box', label: 'Box' }

describe('bringDesktopServers', () => {
  it('pairs each server in turn with the code its server minted', async () => {
    const order: string[] = []
    const dependencies: BringServersDependencies = {
      requestPairing: async (server) => {
        order.push(`offer:${server.label}`)
        return { kind: 'pair', code: `code-${server.label}` }
      },
      pair: async (code) => {
        order.push(`pair:${code}`)
        return { hostId: `host-${code}` }
      }
    }
    const results = await bringDesktopServers([mini, vm], dependencies, {
      isCancelled: () => false
    })
    expect(order).toEqual(['offer:Topoductor', 'pair:code-Topoductor', 'offer:VM', 'pair:code-VM'])
    expect(results).toEqual([
      { server: mini, kind: 'paired', hostId: 'host-code-Topoductor' },
      { server: vm, kind: 'paired', hostId: 'host-code-VM' }
    ])
  })

  it('keeps going when a server refuses, fails to answer or fails to pair', async () => {
    const pair = vi.fn(async (code: string) => {
      if (code === 'bad') {
        throw new Error('pairing failed')
      }
      return { hostId: 'paired-box' }
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const results = await bringDesktopServers(
      [mini, vm, box],
      {
        requestPairing: async (server) => {
          if (server === mini) {
            return { kind: 'refused', message: 'Sign this server in to Topo' }
          }
          if (server === vm) {
            return { kind: 'pair', code: 'bad' }
          }
          return { kind: 'pair', code: 'good' }
        },
        pair
      },
      { isCancelled: () => false }
    )
    warn.mockRestore()
    expect(results).toEqual([
      { server: mini, kind: 'relayed', reason: 'Sign this server in to Topo' },
      { server: vm, kind: 'relayed', reason: null },
      { server: box, kind: 'paired', hostId: 'paired-box' }
    ])
    expect(pair).toHaveBeenCalledTimes(2)
  })

  it('treats a thrown offer request as staying relayed', async () => {
    const results = await bringDesktopServers(
      [mini],
      {
        requestPairing: () => Promise.reject(new Error('socket closed')),
        pair: vi.fn()
      },
      { isCancelled: () => false }
    )
    expect(results).toEqual([{ server: mini, kind: 'relayed', reason: null }])
  })

  it('stops before the next server once cancelled and reports progress per server', async () => {
    let cancelled = false
    const started: number[] = []
    const results = await bringDesktopServers(
      [mini, vm],
      {
        requestPairing: async () => ({ kind: 'pair', code: 'c' }),
        pair: async () => {
          cancelled = true
          return { hostId: 'h' }
        }
      },
      { isCancelled: () => cancelled, onStart: (_server, at) => started.push(at) }
    )
    expect(started).toEqual([0])
    expect(results).toHaveLength(1)
  })
})
