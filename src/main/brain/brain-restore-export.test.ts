import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BrainStore } from './brain-store'
import { brainPageExportPath } from './brain-markdown-export'

let clock = 1_000
const cleanups: (() => void)[] = []

function open(exportDir?: string): BrainStore {
  const store = BrainStore.open(':memory:', { hostId: 'host-a', now: () => clock, exportDir })
  cleanups.push(() => store.dispose())
  return store
}

function remember(store: BrainStore, title: string, body: string, scope = 'global') {
  const proposal = store.propose({ scope, title, body, proposedBy: 'agent' })
  return store.decide(proposal.id, 'approve')!
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup()
  }
  clock = 1_000
})

describe('BrainStore restore', () => {
  it('brings a forgotten page back with its content', () => {
    const store = open()
    const page = remember(store, 'Release flow', 'Use release-local.')
    clock++
    store.forget(page.id, 'person')
    expect(store.getPage(page.id)).toBeNull()
    clock++
    const back = store.restore(page.id, 'person')
    expect(back).toMatchObject({ id: page.id, title: 'Release flow', body: 'Use release-local.' })
    expect(store.search('release', ['global']).map((hit) => hit.id)).toEqual([page.id])
  })

  it('fails for a page that never existed', () => {
    expect(() => open().restore('nope', 'person')).toThrow('brain_page_not_found')
  })
})

describe('BrainStore search misses', () => {
  it('logs searches that found nothing', () => {
    const store = open()
    remember(store, 'Deploy', 'Use release-local.')
    store.search('deploy', ['global'])
    store.search('despliegue', ['global'])
    expect(store.searchMisses().map((miss) => miss.query)).toEqual(['despliegue'])
  })
})

describe('BrainStore markdown export', () => {
  it('writes, moves and removes page files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'brain-export-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const store = open(dir)
    const page = remember(store, 'Mergear PRs', 'Squash siempre.', 'repo:github.com/avena/panel')
    const path = brainPageExportPath(dir, page)
    expect(path).toBe(join(dir, 'repo', 'github.com', 'avena', 'panel', 'mergear-prs.md'))
    expect(readFileSync(path, 'utf8')).toContain('# Mergear PRs\n\nSquash siempre.')

    clock++
    const renamed = store.propose({
      pageId: page.id,
      scope: 'global',
      title: 'Mergear',
      body: 'x',
      proposedBy: 'agent'
    })
    const moved = store.decide(renamed.id, 'approve')!
    expect(existsSync(path)).toBe(false)
    expect(existsSync(brainPageExportPath(dir, moved))).toBe(true)

    clock++
    store.forget(page.id, 'person')
    expect(existsSync(brainPageExportPath(dir, moved))).toBe(false)
  })
})
