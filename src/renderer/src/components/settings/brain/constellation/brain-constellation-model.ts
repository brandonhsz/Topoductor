// Turns brain pages into stars: each scope gets a band of the figure and a colour, global first,
// then the busiest repos; a page checked recently shines brighter.
import { BRAIN_GLOBAL_SCOPE, type BrainPage } from '../../../../../../shared/brain/brain-types'
import { CONSTELLATION_BANDS } from './brain-constellation-figures'
import type { ConstellationStar } from './brain-constellation-scene'

// Gold for what holds everywhere, then one hue per scope band (the scene's own night palette).
export const CONSTELLATION_BAND_COLORS = [
  '#ffcf6b',
  '#6fe3ff',
  '#b39bff',
  '#ff8aa0',
  '#7dffc4'
] as const

const FADE_MS = 180 * 24 * 60 * 60 * 1000

export type ConstellationLegendEntry = { scope: string; color: string; count: number }

export function constellationOf(
  pages: readonly BrainPage[],
  now: number
): { stars: ConstellationStar[]; legend: ConstellationLegendEntry[] } {
  const counts = new Map<string, number>()
  for (const page of pages) {
    counts.set(page.scope, (counts.get(page.scope) ?? 0) + 1)
  }
  const scopes = [...counts.keys()].sort((a, b) => {
    if (a === BRAIN_GLOBAL_SCOPE || b === BRAIN_GLOBAL_SCOPE) {
      return a === BRAIN_GLOBAL_SCOPE ? -1 : 1
    }
    return (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b)
  })
  const bandOf = new Map(scopes.map((scope, i) => [scope, i % CONSTELLATION_BANDS]))
  const stars = pages.map((page) => {
    const band = bandOf.get(page.scope) ?? 0
    const checked = page.verifiedAt ?? page.createdAt
    return {
      id: page.id,
      band,
      color: CONSTELLATION_BAND_COLORS[band],
      freshness: Math.max(0, Math.min(1, 1 - (now - checked) / FADE_MS))
    }
  })
  const legend = scopes.map((scope) => {
    const band = bandOf.get(scope) ?? 0
    return { scope, color: CONSTELLATION_BAND_COLORS[band], count: counts.get(scope) ?? 0 }
  })
  return { stars, legend }
}
