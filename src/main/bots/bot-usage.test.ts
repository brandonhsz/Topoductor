import { describe, expect, it } from 'vitest'
import type { UsageCall } from '../../shared/backend/backend-service-contract'
import { readBotUsage } from './bot-usage'

type Rows = Record<string, unknown[]>

function invokeWith(enabled: { claude: boolean; codex: boolean }, rows: Rows) {
  const calls: UsageCall[] = []
  const invoke = async (call: UsageCall): Promise<unknown> => {
    calls.push(call)
    const [provider, action] = call.method.split(':')
    if (action === 'getScanState') {
      return { enabled: provider === 'claudeUsage' ? enabled.claude : enabled.codex }
    }
    const range =
      call.params && typeof call.params === 'object' && 'range' in call.params
        ? String(call.params.range)
        : ''
    return rows[`${provider}:${range}`] ?? []
  }
  return { invoke, calls }
}

const claudeRow = (key: string, cost: number | null, tokens: number, sessions = 1) => ({
  key,
  label: key,
  sessions,
  turns: 1,
  inputTokens: tokens,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  estimatedCostUsd: cost
})

const codexRow = (key: string, cost: number, tokens: number) => ({
  key,
  label: key,
  sessions: 1,
  events: 1,
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  reasoningOutputTokens: 0,
  totalTokens: tokens,
  estimatedCostUsd: cost,
  hasInferredPricing: false
})

describe('readBotUsage', () => {
  it('splits the home and worker worktrees and ignores other projects', async () => {
    const { invoke } = invokeWith(
      { claude: true, codex: true },
      {
        'claudeUsage:7d': [
          claudeRow('worktree:folder:home', 1.5, 100),
          claudeRow('worktree:repo::/w1', 2, 200),
          claudeRow('worktree:repo::/other', 9, 900)
        ],
        'codexUsage:7d': [codexRow('worktree:repo::/w1', 0.5, 50)],
        'claudeUsage:30d': [claudeRow('worktree:folder:home', 3, 300)]
      }
    )
    const usage = await readBotUsage({
      invoke,
      homeWorktreeId: 'folder:home',
      workerWorktreeIds: ['repo::/w1', 'repo::/w1']
    })
    expect(usage.tracking).toEqual({ claude: true, codex: true })
    expect(usage.periods['7d'].home).toEqual({
      costUsd: 1.5,
      costPartial: false,
      tokens: 100,
      sessions: 1
    })
    expect(usage.periods['7d'].workers).toEqual({
      costUsd: 2.5,
      costPartial: false,
      tokens: 250,
      sessions: 2
    })
    expect(usage.periods['30d'].home.costUsd).toBe(3)
    expect(usage.periods['30d'].workers.tokens).toBe(0)
  })

  it('marks cost partial when a row has tokens without a price', async () => {
    const { invoke } = invokeWith(
      { claude: true, codex: false },
      { 'claudeUsage:7d': [claudeRow('worktree:folder:home', null, 40)] }
    )
    const usage = await readBotUsage({
      invoke,
      homeWorktreeId: 'folder:home',
      workerWorktreeIds: []
    })
    expect(usage.periods['7d'].home).toMatchObject({ costUsd: 0, costPartial: true, tokens: 40 })
  })

  it('reads no breakdown from a provider whose tracking is off', async () => {
    const { invoke, calls } = invokeWith({ claude: false, codex: false }, {})
    const usage = await readBotUsage({
      invoke,
      homeWorktreeId: 'folder:home',
      workerWorktreeIds: []
    })
    expect(usage.tracking).toEqual({ claude: false, codex: false })
    expect(calls.every((call) => call.method.endsWith(':getScanState'))).toBe(true)
  })
})
