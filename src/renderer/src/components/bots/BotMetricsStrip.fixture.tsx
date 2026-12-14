// The top of a bot's Home: a busy week with failures, and one on a computer that doesn't track usage.
import { defineFixture } from '../../component-fixtures/component-fixture'
import { BotMetricsStrip } from './BotMetricsStrip'

export const busy = defineFixture({
  width: 340,
  render: () => (
    <BotMetricsStrip metrics={{ runs: { total: 24, failed: 2 }, chats: 7 }} spendUsd={12.4} />
  )
})

export const untracked = defineFixture({
  width: 340,
  render: () => (
    <BotMetricsStrip metrics={{ runs: { total: 3, failed: 0 }, chats: 1 }} spendUsd={null} />
  )
})
