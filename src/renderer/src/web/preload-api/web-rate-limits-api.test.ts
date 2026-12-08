import { beforeEach, expect, it, vi } from 'vitest'
import { createEmptyRateLimitState } from '../../../../shared/rate-limit-state-factory'
import { callRuntimeResult } from './web-runtime-calls'
import { createRateLimitsApi } from './web-rate-limits-api'

vi.mock('./web-runtime-calls', () => ({
  callRuntimeResult: vi.fn()
}))

beforeEach(() => {
  vi.mocked(callRuntimeResult)
    .mockReset()
    .mockResolvedValue({ rateLimits: createEmptyRateLimitState() })
})

it('routes single-provider explicit refreshes with refreshProvider instead of global refresh', async () => {
  const api = createRateLimitsApi()
  await api.refreshGrok()
  await api.refreshCursor()
  await api.refreshOpenCodeGo()
  await api.refreshZcode()
  await api.refresh()

  expect(vi.mocked(callRuntimeResult).mock.calls).toEqual([
    ['accounts.list', { refreshUsage: true, refreshProvider: 'grok' }, 30_000],
    ['accounts.list', { refreshUsage: true, refreshProvider: 'cursor' }, 30_000],
    ['accounts.list', { refreshUsage: true, refreshProvider: 'opencode-go' }, 30_000],
    ['accounts.list', { refreshUsage: true, refreshProvider: 'zcode' }, 30_000],
    ['accounts.list', { refreshUsage: true }, 30_000]
  ])
})
