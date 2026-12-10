import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BrainStore } from './brain-store'

const REPO = 'repo:github.com/avena/panel'

let clock = 1_000
const stores: BrainStore[] = []

function open(path = ':memory:'): BrainStore {
  const store = BrainStore.open(path, { hostId: 'host-a', now: () => clock })
  stores.push(store)
  return store
}

function remember(store: BrainStore, title: string, body: string, scope = 'global') {
  const proposal = store.propose({ scope, title, body, proposedBy: 'agent' })
  return store.decide(proposal.id, 'approve')!
}

afterEach(() => {
  for (const store of stores.splice(0)) {
    store.dispose()
  }
  clock = 1_000
})

describe('BrainStore', () => {
  it('keeps proposals out of pages until approved', () => {
    const store = open()
    const proposal = store.propose({
      scope: 'global',
      title: 'Responder en español',
      body: 'El dueño quiere respuestas en español.',
      reason: 'lo pidió',
      proposedBy: 'agent'
    })

    expect(store.inbox().map((entry) => entry.id)).toEqual([proposal.id])
    expect(store.list(['global'])).toEqual([])

    const page = store.decide(proposal.id, 'approve')
    expect(page?.slug).toBe('responder-en-espanol')
    expect(page?.verifiedAt).toBe(clock)
    expect(store.inbox()).toEqual([])
    expect(() => store.decide(proposal.id, 'reject')).toThrow('brain_proposal_decided')
  })

  it('rejecting writes nothing', () => {
    const store = open()
    const proposal = store.propose({ scope: 'global', title: 'x', body: 'y', proposedBy: 'agent' })
    expect(store.decide(proposal.id, 'reject')).toBeNull()
    expect(store.list(['global'])).toEqual([])
    expect(store.proposal(proposal.id)?.status).toBe('rejected')
  })

  it('searches only the caller scopes and folds accents', () => {
    const store = open()
    remember(store, 'Enlace expiró', 'El cuestionario marca el enlace como expirado.', REPO)
    remember(store, 'Otro repo', 'enlace expirado también aquí', 'repo:github.com/avena/otro')

    const hits = store.search('expiro', ['global', REPO])
    expect(hits.map((hit) => hit.title)).toEqual(['Enlace expiró'])
    expect(hits[0]?.snippet).toContain('[')
    expect(store.search('   ', ['global', REPO])).toEqual([])
  })

  it('updates a page in place from a proposal that names it', () => {
    const store = open()
    const page = remember(store, 'Deploy', 'Se hace con vercel.')
    clock = 2_000
    const edit = store.propose({
      pageId: page.id,
      scope: 'global',
      title: 'Deploy',
      body: 'Se hace al mergear.',
      sources: ['session-1'],
      proposedBy: 'agent'
    })
    const updated = store.decide(edit.id, 'approve')!

    expect(updated.id).toBe(page.id)
    expect(updated.slug).toBe('deploy')
    expect(updated.createdAt).toBe(1_000)
    expect(updated.rev).not.toBe(page.rev)
    expect(store.search('vercel', ['global'])).toEqual([])
    expect(store.search('mergear', ['global']).map((hit) => hit.id)).toEqual([page.id])
  })

  it('gives same-titled pages distinct slugs per scope', () => {
    const store = open()
    expect(remember(store, 'Notas', 'a').slug).toBe('notas')
    expect(remember(store, 'Notas', 'b').slug).toBe('notas-2')
    expect(remember(store, 'Notas', 'c', REPO).slug).toBe('notas')
  })

  it('reads by id or slug, preferring the narrowest scope', () => {
    const store = open()
    const wide = remember(store, 'Tests', 'global')
    const narrow = remember(store, 'Tests', 'repo', REPO)

    expect(store.read('tests', ['global', REPO])?.id).toBe(narrow.id)
    expect(store.read('tests', ['global'])?.id).toBe(wide.id)
    expect(store.read(narrow.id, ['global'])).toBeNull()
  })

  it('lists every page for the owner, whatever its scope', () => {
    const store = open()
    remember(store, 'B', 'x', REPO)
    const gone = remember(store, 'Borrada', 'x')
    remember(store, 'A', 'x')
    store.forget(gone.id, 'person')

    expect(store.pages().map((page) => [page.scope, page.title])).toEqual([
      ['global', 'A'],
      [REPO, 'B']
    ])
  })

  it('forgets with a tombstone that search and reads respect', () => {
    const store = open()
    const page = remember(store, 'Viejo', 'hecho caducado')
    store.forget(page.id, 'person')

    expect(store.getPage(page.id)).toBeNull()
    expect(store.search('caducado', ['global'])).toEqual([])
    expect(() => store.forget(page.id, 'person')).toThrow('brain_page_not_found')
  })

  it('verify stamps the time without changing the content', () => {
    const store = open()
    const page = remember(store, 'Hecho', 'sigue vigente')
    clock = 5_000
    const verified = store.verify(page.id, 'person')
    expect(verified.verifiedAt).toBe(5_000)
    expect(verified.body).toBe('sigue vigente')
  })

  it('caps the index and groups it by scope, widest first', () => {
    const store = open()
    remember(store, 'B repo', 'x', REPO)
    remember(store, 'A global', 'x')
    remember(store, 'C global', 'x')

    expect(store.index(['global', REPO]).markdown).toBe(
      [
        '## global',
        '- A global (`a-global`)',
        '- C global (`c-global`)',
        `## ${REPO}`,
        '- B repo (`b-repo`)'
      ].join('\n')
    )
    const capped = store.index(['global', REPO], 2)
    expect(capped.truncated).toBe(true)
    expect(capped.pages).toBe(3)
  })

  it('keeps its host id and pages across reopen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'brain-store-'))
    try {
      const path = join(dir, 'brain.sqlite')
      const first = open(path)
      remember(first, 'Persiste', 'sí')
      first.dispose()
      stores.splice(stores.indexOf(first), 1)

      const reopened = BrainStore.open(path, { hostId: 'other' })
      stores.push(reopened)
      expect(reopened.hostId).toBe('host-a')
      expect(reopened.list(['global']).map((page) => page.title)).toEqual(['Persiste'])
    } finally {
      for (const store of stores.splice(0)) {
        store.dispose()
      }
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
