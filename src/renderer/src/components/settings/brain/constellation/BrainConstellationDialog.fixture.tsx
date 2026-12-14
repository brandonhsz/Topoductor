import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type { BrainPage } from '../../../../../../shared/brain/brain-types'
import { BrainConstellationDialog } from './BrainConstellationDialog'

const DAY = 24 * 60 * 60 * 1000
const now = Date.now()
const SCOPES = [
  'global',
  'repo:github.com/example/panel',
  'repo:github.com/example/topo',
  'repo:github.com/example/mobile',
  'workspace:sample'
]
const TITLES = [
  'Answer in Spanish',
  'Releases ship from this Mac',
  'Squash when merging PRs',
  'Tests need --maxWorkers=2',
  'Deploys run on merge',
  'Use pnpm, never npm',
  'Screenshots only with fixtures',
  'Feature flags live in PostHog'
]

const PAGES: BrainPage[] = Array.from({ length: 84 }, (_, i) => ({
  id: `page-${i}`,
  scope: SCOPES[i < 28 ? 0 : 1 + (i % 4)],
  slug: `page-${i}`,
  title: TITLES[i % TITLES.length],
  body: 'Sample page for the constellation fixture.',
  tags: [],
  sources: [],
  localOnly: false,
  verifiedAt: now - ((i * 37) % 200) * DAY,
  rev: `rev-${i}`,
  createdAt: now - 220 * DAY,
  updatedAt: now - DAY
}))

export const brain = defineFixture({
  width: 1200,
  render: () => (
    <div className="h-[760px]">
      <BrainConstellationDialog open onOpenChange={() => {}} pages={PAGES} waiting={3} />
    </div>
  )
})

export const empty = defineFixture({
  width: 900,
  render: () => (
    <div className="h-[600px]">
      <BrainConstellationDialog open onOpenChange={() => {}} pages={[]} waiting={0} />
    </div>
  )
})
