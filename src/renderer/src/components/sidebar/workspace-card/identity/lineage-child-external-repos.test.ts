import { describe, expect, it } from 'vitest'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { selectLineageChildExternalRepos } from './lineage-child-external-repos'

const repo = (id: string): Repo => ({
  id,
  path: `/r/${id}`,
  displayName: id,
  badgeColor: '#000',
  addedAt: 1,
  kind: 'git'
})

describe('selectLineageChildExternalRepos', () => {
  it("lists other projects' children once, in child order, skipping the parent's own", () => {
    const repos = [repo('topo'), repo('at'), repo('mobile')]
    expect(
      selectLineageChildExternalRepos(
        repos,
        ['topo::/a', 'mobile::/b', 'at::/c', 'mobile::/d', 'gone::/e'],
        'topo'
      ).map((entry) => entry.id)
    ).toEqual(['mobile', 'at'])
  })
})
