import { describe, expect, it, vi } from 'vitest'
import type {
  ProviderRateLimits,
  RateLimitBucket
} from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { getUsageHeadlineSection } from './usage/usage-headline-sections'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))

function bucket(group: string, usedPercent: number): RateLimitBucket {
  return {
    name: `${group} weekly`,
    group,
    usedPercent,
    windowMinutes: 10_080,
    resetsAt: null,
    resetDescription: null
  }
}

function antigravity(buckets: RateLimitBucket[]): ProviderRateLimits {
  return {
    provider: 'antigravity',
    session: null,
    weekly: null,
    buckets,
    updatedAt: 1,
    error: null,
    status: 'ok'
  }
}

describe('Antigravity usage headline', () => {
  it('reads the Gemini pool when a spent Claude/GPT pool sits beside it', () => {
    const gemini = bucket('Gemini models', 20)
    const headline = getUsageHeadlineSection(
      antigravity([gemini, bucket('Claude and GPT models', 100)])
    )
    expect(headline?.window).toBe(gemini)
  })

  it('falls back to the tightest pool when the account has no Gemini pool', () => {
    const other = bucket('Claude and GPT models', 70)
    expect(getUsageHeadlineSection(antigravity([other]))?.window).toBe(other)
  })
})
