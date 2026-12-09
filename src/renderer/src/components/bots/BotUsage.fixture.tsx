// A bot's Usage page: spend with workers, a partly unpriced month, and tracking turned off.
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { Bot } from '../../../../shared/bot-types'
import type { BotUsageView } from '../../../../shared/bots/bot-usage'
import { BotUsageSection } from '../settings/bots/BotUsageSection'

const triage: Bot = {
  id: 'bot-triage',
  name: 'Triage',
  hostId: 'local',
  folder: 'triage',
  folderWorkspaceId: 'fw-triage',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-triage',
  createdAt: 1,
  updatedAt: 1
}

const SPENT: BotUsageView = {
  tracking: { claude: true, codex: false },
  periods: {
    '7d': {
      home: { costUsd: 4.12, costPartial: false, tokens: 1_840_000, sessions: 9 },
      workers: { costUsd: 7.9, costPartial: false, tokens: 3_420_000, sessions: 4 }
    },
    '30d': {
      home: { costUsd: 15.3, costPartial: false, tokens: 6_900_000, sessions: 31 },
      workers: { costUsd: 28.45, costPartial: true, tokens: 12_100_000, sessions: 14 }
    }
  }
}

function stubUsage(usage: BotUsageView): () => void {
  return () => {
    const runtime: unknown = window.api.runtime
    Reflect.set(window.api, 'runtime', {
      ...(typeof runtime === 'object' ? runtime : {}),
      call: async ({ method }: { method: string }) =>
        method === 'bots.usage.get'
          ? { ok: true, result: { usage } }
          : { ok: false, error: { code: 'runtime_error', message: method } }
    })
  }
}

export const spent = defineFixture({
  width: 360,
  setup: stubUsage(SPENT),
  render: () => <BotUsageSection bot={triage} />
})

export const trackingOff = defineFixture({
  width: 360,
  setup: stubUsage({ ...SPENT, tracking: { claude: false, codex: false } }),
  render: () => <BotUsageSection bot={triage} />
})
