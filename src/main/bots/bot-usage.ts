// A bot's spend: the usage logs' per-worktree rows for its home and the worktrees its workers ran in.
import * as z from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { UsageCall } from '../../shared/backend/backend-service-contract'
import {
  addBotUsage,
  BOT_USAGE_RANGES,
  NO_BOT_USAGE,
  usageProjectKeyOfWorktree,
  type BotUsagePeriod,
  type BotUsageTotals,
  type BotUsageView
} from '../../shared/bots/bot-usage'

const ScanStateSchema = lazyZodSchema(() => z.object({ enabled: z.boolean() }))

type UsageInvoke = (call: UsageCall) => Promise<unknown>

type UsageProvider = 'claudeUsage' | 'codexUsage'

/** The fields both providers' project breakdown rows share, read loosely across the process line. */
type ProjectRow = {
  key: string
  sessions: number
  estimatedCostUsd: number | null
  tokens: number
}

const ProjectRowsSchema = lazyZodSchema(() => {
  const count = z.number().nonnegative().catch(0)
  return z.array(
    z.object({
      key: z.string(),
      sessions: count,
      estimatedCostUsd: z.number().nullable().catch(null),
      inputTokens: count,
      outputTokens: count,
      cacheReadTokens: count,
      cacheWriteTokens: count,
      totalTokens: count
    })
  )
})

function readProjectRows(provider: UsageProvider, raw: unknown): ProjectRow[] {
  const parsed = ProjectRowsSchema.safeParse(raw)
  if (!parsed.success) {
    return []
  }
  return parsed.data.map((row) => ({
    key: row.key,
    sessions: row.sessions,
    estimatedCostUsd: row.estimatedCostUsd,
    // Codex reports its own total; Claude's is the sum of its four kinds.
    tokens:
      provider === 'codexUsage'
        ? row.totalTokens
        : row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheWriteTokens
  }))
}

function totalsOf(rows: readonly ProjectRow[]): BotUsageTotals {
  return rows.reduce<BotUsageTotals>(
    (sum, row) =>
      addBotUsage(sum, {
        costUsd: row.estimatedCostUsd ?? 0,
        costPartial: row.estimatedCostUsd === null && row.tokens > 0,
        tokens: row.tokens,
        sessions: row.sessions
      }),
    NO_BOT_USAGE
  )
}

async function trackingOn(invoke: UsageInvoke, provider: UsageProvider): Promise<boolean> {
  const state = await invoke({ method: `${provider}:getScanState` }).catch(() => null)
  return ScanStateSchema.safeParse(state).data?.enabled === true
}

export async function readBotUsage(input: {
  invoke: UsageInvoke
  homeWorktreeId: string
  workerWorktreeIds: readonly string[]
}): Promise<BotUsageView> {
  const homeKey = usageProjectKeyOfWorktree(input.homeWorktreeId)
  const workerKeys = new Set(
    input.workerWorktreeIds.map(usageProjectKeyOfWorktree).filter((key) => key !== homeKey)
  )
  const [claude, codex] = await Promise.all([
    trackingOn(input.invoke, 'claudeUsage'),
    trackingOn(input.invoke, 'codexUsage')
  ])
  const providers: UsageProvider[] = [
    ...(claude ? (['claudeUsage'] as const) : []),
    ...(codex ? (['codexUsage'] as const) : [])
  ]

  const period = async (range: (typeof BOT_USAGE_RANGES)[number]): Promise<BotUsagePeriod> => {
    const rows = (
      await Promise.all(
        providers.map(async (provider) =>
          readProjectRows(
            provider,
            await input.invoke({
              method: `${provider}:getBreakdown`,
              params: { scope: 'topo', range, kind: 'project' }
            })
          )
        )
      )
    ).flat()
    return {
      home: totalsOf(rows.filter((row) => row.key === homeKey)),
      workers: totalsOf(rows.filter((row) => workerKeys.has(row.key)))
    }
  }

  const [week, month] = await Promise.all(BOT_USAGE_RANGES.map(period))
  return { tracking: { claude, codex }, periods: { '7d': week, '30d': month } }
}
