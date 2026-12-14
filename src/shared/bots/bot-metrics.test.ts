import { describe, expect, it } from 'vitest'
import { botMetrics } from './bot-metrics'

const DAY = 24 * 60 * 60 * 1000
const NOW = 100 * DAY

describe('botMetrics', () => {
  it('counts the last week of runs and chats, skipped runs left out', () => {
    expect(
      botMetrics(
        [
          { status: 'completed', createdAt: NOW - DAY },
          { status: 'dispatch_failed', createdAt: NOW - 2 * DAY },
          { status: 'paused', createdAt: NOW - 3 * DAY },
          { status: 'skipped_precheck', createdAt: NOW - DAY },
          { status: 'completed', createdAt: NOW - 8 * DAY }
        ],
        [{ lastActivityAt: NOW - 1 }, { lastActivityAt: NOW - 9 * DAY }],
        NOW
      )
    ).toEqual({ runs: { total: 3, failed: 2 }, chats: 1 })
  })
})
