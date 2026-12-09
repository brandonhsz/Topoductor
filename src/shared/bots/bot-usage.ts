// A bot's spend over its home and its workers' worktrees, as the host's usage logs attribute them.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const BOT_USAGE_RANGES = ['7d', '30d'] as const
export type BotUsageRange = (typeof BOT_USAGE_RANGES)[number]

const BotUsageTotalsSchema = lazyZodSchema(() =>
  z.object({
    /** API-equivalent dollars, not what the plan bills. */
    costUsd: z.number(),
    /** Some tokens had no known price, so `costUsd` leaves them out. */
    costPartial: z.boolean(),
    tokens: z.number(),
    sessions: z.number()
  })
)
export type BotUsageTotals = z.infer<typeof BotUsageTotalsSchema>

const BotUsagePeriodSchema = lazyZodSchema(() =>
  z.object({ home: BotUsageTotalsSchema, workers: BotUsageTotalsSchema })
)
export type BotUsagePeriod = z.infer<typeof BotUsagePeriodSchema>

export const BotUsageViewSchema = lazyZodSchema(() =>
  z.object({
    /** Usage tracking is off for an agent until the owner turns it on in Usage. */
    tracking: z.object({ claude: z.boolean(), codex: z.boolean() }),
    periods: z.object({ '7d': BotUsagePeriodSchema, '30d': BotUsagePeriodSchema })
  })
)
export type BotUsageView = z.infer<typeof BotUsageViewSchema>

export const NO_BOT_USAGE: BotUsageTotals = {
  costUsd: 0,
  costPartial: false,
  tokens: 0,
  sessions: 0
}

export function addBotUsage(a: BotUsageTotals, b: BotUsageTotals): BotUsageTotals {
  return {
    costUsd: a.costUsd + b.costUsd,
    costPartial: a.costPartial || b.costPartial,
    tokens: a.tokens + b.tokens,
    sessions: a.sessions + b.sessions
  }
}

/** The usage logs' project key for a worktree or folder workspace. */
export function usageProjectKeyOfWorktree(worktreeId: string): string {
  return `worktree:${worktreeId}`
}
