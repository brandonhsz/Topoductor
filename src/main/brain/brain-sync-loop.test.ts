import { afterEach, describe, expect, it } from 'vitest'
import { BrainStore } from './brain-store'
import { inProcessBrain } from './brain-ops'
import { BrainSyncLoop, type BrainSyncRuntime } from './brain-sync-loop'
import { OrchestrationError } from '../runtime/orchestration/orchestration-error'

let clock = 1_000
const stores: BrainStore[] = []

function host(hostId: string): BrainStore {
  const store = BrainStore.open(':memory:', { hostId, now: () => clock++ })
  stores.push(store)
  return store
}

function remember(store: BrainStore, title: string): void {
  const proposal = store.propose({ scope: 'global', title, body: title, proposedBy: 'agent' })
  store.decide(proposal.id, 'approve')
}

function desktopWith(
  desktop: BrainStore,
  servers: Record<string, BrainStore | 'old' | 'shared'>
): BrainSyncRuntime & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    brain: () => inProcessBrain(() => desktop),
    listOrchestrationWorkerServers: async () =>
      Object.keys(servers).map((environmentId) => ({ environmentId })),
    resolveOrchestrationWorkerServer: async (id) =>
      servers[id] === 'shared' ? { sharedHost: true } : {},
    callOrchestrationWorkerServer: async (id, method, params) => {
      calls.push(`${id} ${method}`)
      const server = servers[id]
      if (server === 'old' || server === 'shared') {
        throw new OrchestrationError('method_not_found', method)
      }
      const input = JSON.parse(JSON.stringify(params))
      return method === 'brain.sync.pull'
        ? JSON.parse(JSON.stringify(server.syncPull(input.vector)))
        : server.syncPush(input.ops)
    }
  }
}

const titles = (store: BrainStore) =>
  store
    .pages()
    .map((page) => page.title)
    .sort()

afterEach(() => {
  for (const store of stores.splice(0)) {
    store.dispose()
  }
  clock = 1_000
})

describe('BrainSyncLoop', () => {
  it('makes the desktop and every server converge', async () => {
    const desktop = host('desktop')
    const a = host('a')
    const b = host('b')
    remember(desktop, 'From desktop')
    remember(a, 'From a')
    remember(b, 'From b')
    const loop = new BrainSyncLoop(desktopWith(desktop, { a, b }))

    await loop.syncAll()
    await loop.syncAll()

    const all = ['From a', 'From b', 'From desktop']
    expect(titles(desktop)).toEqual(all)
    expect(titles(a)).toEqual(all)
    expect(titles(b)).toEqual(all)
  })

  it('stops asking an old server until it reconnects, and skips shared hosts', async () => {
    const desktop = host('desktop')
    const runtime = desktopWith(desktop, { old: 'old', shared: 'shared' })
    const loop = new BrainSyncLoop(runtime)

    await loop.syncAll()
    await loop.syncAll()
    expect(runtime.calls).toEqual(['old brain.sync.pull'])

    loop.serverReady('old')
    await loop.syncServer('old')
    expect(runtime.calls).toEqual(['old brain.sync.pull', 'old brain.sync.pull'])
  })
})
