import { defineFixture } from '../../../component-fixtures/component-fixture'
import type {
  BrainPage,
  BrainProposal,
  BrainSearchMiss
} from '../../../../../shared/brain/brain-types'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../../../runtime/hosts/selection/settings-host-scope'
import { BrainSettingsPane } from './BrainSettingsPane'

const DAY = 24 * 60 * 60 * 1000
const now = Date.now()

function page(
  id: string,
  scope: string,
  title: string,
  body: string,
  verifiedDaysAgo: number | null
): BrainPage {
  return {
    id,
    scope,
    slug: title.toLowerCase().replaceAll(' ', '-'),
    title,
    body,
    tags: [],
    sources: [],
    localOnly: false,
    verifiedAt: verifiedDaysAgo === null ? null : now - verifiedDaysAgo * DAY,
    rev: id,
    createdAt: now - 30 * DAY,
    updatedAt: now - DAY
  }
}

const PAGES: BrainPage[] = [
  page('p1', 'global', 'Answer in Spanish', 'The owner wants every reply in Spanish.', 2),
  page(
    'p2',
    'global',
    'Releases ship from this Mac',
    'Run release-local instead of waiting for the Release on main Action.',
    9
  ),
  page(
    'p3',
    'repo:github.com/example/panel',
    'Deploys run on merge',
    'Vercel deploys the panel when a PR merges to master; no manual step.',
    120
  )
]

const MISSES: BrainSearchMiss[] = [
  { query: 'despliegue staging', scopes: ['global'], at: now - 2 * 3_600_000 },
  { query: 'feature flags panel', scopes: ['global'], at: now - 2 * DAY }
]

const INBOX: BrainProposal[] = [
  {
    id: 'q1',
    pageId: null,
    scope: 'repo:github.com/example/panel',
    title: 'Tests need --maxWorkers=2',
    body: 'Running the full suite without --maxWorkers=2 runs out of memory on this machine.',
    tags: [],
    sources: ['session-1'],
    reason: 'Seen twice while fixing the checkout flow',
    proposedBy: 'agent',
    status: 'pending',
    createdAt: now - 3_600_000,
    decidedAt: null
  }
]

function stubBrain(
  pages: BrainPage[],
  inbox: BrainProposal[],
  misses: BrainSearchMiss[] = []
): () => void {
  return () => {
    const runtime: unknown = window.api.runtime
    Reflect.set(window.api, 'runtime', {
      ...(typeof runtime === 'object' ? runtime : {}),
      call: async ({ method }: { method: string }) =>
        method === 'brain.pages'
          ? { ok: true, result: pages }
          : method === 'brain.inbox.list'
            ? { ok: true, result: inbox }
            : method === 'brain.searchMisses'
              ? { ok: true, result: misses }
              : { ok: false, error: { code: 'runtime_error', message: method } }
    })
  }
}

export const withInbox = defineFixture({
  width: 720,
  setup: stubBrain(PAGES, INBOX, MISSES),
  render: () => <BrainSettingsPane hostScope={LOCAL_SETTINGS_HOST_SCOPE} />
})

export const empty = defineFixture({
  width: 720,
  setup: stubBrain([], []),
  render: () => <BrainSettingsPane hostScope={LOCAL_SETTINGS_HOST_SCOPE} />
})
