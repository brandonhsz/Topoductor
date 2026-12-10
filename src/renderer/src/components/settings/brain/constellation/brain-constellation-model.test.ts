import { describe, expect, it } from 'vitest'
import type { BrainPage } from '../../../../../../shared/brain/brain-types'
import { CONSTELLATION_DUST, dustPositions, starPosition } from './brain-constellation-figures'
import { CONSTELLATION_BAND_COLORS, constellationOf } from './brain-constellation-model'

const DAY = 24 * 60 * 60 * 1000
const NOW = 400 * DAY

function page(id: string, scope: string, checkedDaysAgo: number | null): BrainPage {
  return {
    id,
    scope,
    slug: id,
    title: id,
    body: '',
    tags: [],
    sources: [],
    localOnly: false,
    verifiedAt: checkedDaysAgo === null ? null : NOW - checkedDaysAgo * DAY,
    rev: id,
    createdAt: NOW - 300 * DAY,
    updatedAt: NOW
  }
}

describe('constellationOf', () => {
  it('puts global first in gold, then the busiest scopes', () => {
    const { legend, stars } = constellationOf(
      [
        page('a', 'repo:small', 1),
        page('b', 'repo:big', 1),
        page('c', 'repo:big', 1),
        page('d', 'global', 0)
      ],
      NOW
    )
    expect(legend.map((entry) => entry.scope)).toEqual(['global', 'repo:big', 'repo:small'])
    expect(stars.find((star) => star.id === 'd')?.color).toBe(CONSTELLATION_BAND_COLORS[0])
  })

  it('makes fresh pages bright and long-unchecked ones dim', () => {
    const { stars } = constellationOf([page('new', 'global', 0), page('old', 'global', null)], NOW)
    expect(stars.map((star) => star.freshness)).toEqual([1, 0])
  })
})

describe('constellation figures', () => {
  it('keeps a page in the same place across openings', () => {
    expect(starPosition('brain', 2, 'page-1')).toEqual(starPosition('brain', 2, 'page-1'))
    expect(starPosition('galaxy', 2, 'page-1')).not.toEqual(starPosition('brain', 2, 'page-1'))
  })

  it('draws every figure inside a bounded space', () => {
    for (const shape of ['brain', 'galaxy', 'planet'] as const) {
      const dust = dustPositions(shape)
      expect(dust).toHaveLength(CONSTELLATION_DUST)
      expect(
        dust.every((point) => point.every((c) => Number.isFinite(c) && Math.abs(c) < 2.5))
      ).toBe(true)
    }
  })
})
