import { describe, expect, it } from 'vitest'
import { collectChanges, pullNumbersFromSubjects } from './build-release-notes.mjs'

describe('build-release-notes', () => {
  it('reads squash-merge PR numbers once each', () => {
    expect(
      pullNumbersFromSubjects([
        'Vista en cuadrícula (#96)',
        'Release 1.4.308',
        'Otra (#97)',
        'Dup (#96)'
      ])
    ).toEqual([96, 97])
  })

  it('expands re-sync PRs into upstream commits tagged Orca', () => {
    const pulls = {
      94: {
        title: 'Re-sync con upstream Orca hasta 12f2b7852e7',
        body: '`stablyai/orca` `195aeb05d87..12f2b7852e7`',
        labels: []
      },
      96: {
        title: 'Vista en cuadrícula para Bots',
        body: '## ELI5\n\nLos bots en cuadrícula.',
        labels: []
      }
    }
    const changes = collectChanges(
      { repo: 'brandonhsz/Topoductor', previousTag: 'v1', head: 'HEAD' },
      {
        mergedPullNumbers: () => [94, 96],
        readPull: (_repo, number) => pulls[number],
        upstreamCommitTitles: (range) => {
          expect(range).toEqual({ base: '195aeb05d87', head: '12f2b7852e7' })
          return ['feat(chat): switch agents (#1)', 'fix(i18n): translate x (#2)']
        }
      }
    )
    expect(changes).toEqual([
      {
        title: 'Vista en cuadrícula para Bots',
        labels: [],
        origin: 'topo',
        description: 'Los bots en cuadrícula.'
      },
      { title: 'feat(chat): switch agents (#1)', origin: 'orca' },
      { title: 'fix(i18n): translate x (#2)', origin: 'orca' }
    ])
  })
})
