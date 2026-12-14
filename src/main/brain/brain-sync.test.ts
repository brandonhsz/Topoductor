import { afterEach, describe, expect, it } from 'vitest'
import { BrainStore } from './brain-store'

let clock = 1_000
const stores: BrainStore[] = []

function host(hostId: string): BrainStore {
  const store = BrainStore.open(':memory:', { hostId, now: () => clock })
  stores.push(store)
  return store
}

function remember(store: BrainStore, title: string, body: string, scope = 'global') {
  const proposal = store.propose({ scope, title, body, proposedBy: 'agent' })
  return store.decide(proposal.id, 'approve')!
}

/** One hub round: pull what `from` has, then push back what it lacks. */
function exchange(hub: BrainStore, spoke: BrainStore): void {
  let pulled = spoke.syncPull(hub.syncPull({}).vector)
  hub.syncPush(pulled.ops)
  while (pulled.more) {
    pulled = spoke.syncPull(hub.syncPull({}).vector)
    hub.syncPush(pulled.ops)
  }
  let pushed = hub.syncPull(pulled.vector)
  spoke.syncPush(pushed.ops)
  while (pushed.more) {
    pushed = hub.syncPull(spoke.syncPull({}).vector)
    spoke.syncPush(pushed.ops)
  }
}

const titles = (store: BrainStore) => store.pages().map((page) => page.title)

afterEach(() => {
  for (const store of stores.splice(0)) {
    store.dispose()
  }
  clock = 1_000
})

describe('brain sync', () => {
  it('converges both ways and relays through the hub', () => {
    const desktop = host('desktop')
    const serverA = host('server-a')
    const serverB = host('server-b')
    remember(desktop, 'Desktop fact', 'one')
    clock++
    remember(serverA, 'Server A fact', 'two')
    clock++
    remember(serverB, 'Server B fact', 'three')

    exchange(desktop, serverA)
    exchange(desktop, serverB)
    exchange(desktop, serverA)

    for (const store of [desktop, serverA, serverB]) {
      expect(titles(store).sort()).toEqual(['Desktop fact', 'Server A fact', 'Server B fact'])
    }
  })

  it('is idempotent: a resent batch applies nothing', () => {
    const desktop = host('desktop')
    const server = host('server')
    remember(server, 'Fact', 'body')
    const batch = server.syncPull({})
    expect(desktop.syncPush(batch.ops).applied).toBe(1)
    expect(desktop.syncPush(batch.ops).applied).toBe(0)
    expect(desktop.syncPull(server.syncPull({}).vector).ops).toEqual([])
  })

  it('a forget on one host is not undone by a host that comes back late', () => {
    const desktop = host('desktop')
    const server = host('server')
    const page = remember(desktop, 'Old fact', 'body')
    exchange(desktop, server)
    clock += 10
    desktop.forget(page.id, 'person')
    exchange(desktop, server)
    expect(titles(server)).toEqual([])
    exchange(desktop, server)
    expect(titles(desktop)).toEqual([])
  })

  it('keeps the losing side of a concurrent edit in the inbox', () => {
    const desktop = host('desktop')
    const server = host('server')
    const page = remember(desktop, 'Deploy', 'v1')
    exchange(desktop, server)

    clock += 10
    const onDesktop = desktop.propose({
      pageId: page.id,
      scope: 'global',
      title: 'Deploy',
      body: 'desktop edit',
      proposedBy: 'agent'
    })
    desktop.decide(onDesktop.id, 'approve')
    clock += 10
    const onServer = server.propose({
      pageId: page.id,
      scope: 'global',
      title: 'Deploy',
      body: 'server edit',
      proposedBy: 'agent'
    })
    server.decide(onServer.id, 'approve')

    exchange(desktop, server)

    expect(desktop.getPage(page.id)?.body).toBe('server edit')
    expect(server.getPage(page.id)?.body).toBe('server edit')
    const conflict = desktop.inbox().find((entry) => entry.reason.startsWith('sync conflict'))
    expect(conflict?.body).toBe('desktop edit')
    expect(conflict?.pageId).toBe(page.id)
  })

  it('never sends local-only or workspace pages', () => {
    const desktop = host('desktop')
    const server = host('server')
    remember(server, 'Shared', 'body')
    remember(server, 'This folder only', 'body', 'workspace:abc')
    exchange(desktop, server)
    expect(titles(desktop)).toEqual(['Shared'])
  })

  it('pages through large batches', () => {
    const desktop = host('desktop')
    const server = host('server')
    for (let n = 0; n < 7; n++) {
      clock++
      remember(server, `Fact ${n}`, 'body')
    }
    let batch = server.syncPull(desktop.syncPull({}).vector, 3)
    let rounds = 1
    while (batch.more) {
      desktop.syncPush(batch.ops)
      batch = server.syncPull(desktop.syncPull({}).vector, 3)
      rounds++
    }
    desktop.syncPush(batch.ops)
    expect(rounds).toBe(3)
    expect(titles(desktop)).toHaveLength(7)
  })
})
