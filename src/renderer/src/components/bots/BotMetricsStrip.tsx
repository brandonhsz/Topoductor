// The top of a bot's Home: its last week in three numbers.
import { formatCost } from '@/components/stats/usage-formatters'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { BotMetrics } from '../../../../shared/bots/bot-metrics'
import { addBotUsage } from '../../../../shared/bots/bot-usage'
import { useBotMetrics } from './use-bot-metrics'
import { useBotUsage } from './use-bot-usage'

function Tile({
  label,
  value,
  detail,
  warn = false
}: {
  label: string
  value: string
  detail?: string
  warn?: boolean
}): React.JSX.Element {
  return (
    <div className="min-w-0 rounded-md bg-foreground/[0.045] px-2.5 py-2 dark:bg-background/50">
      <div className="truncate text-2xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">{value}</div>
      {detail ? (
        <div
          className={cn('truncate text-2xs', warn ? 'text-destructive' : 'text-muted-foreground')}
        >
          {detail}
        </div>
      ) : null}
    </div>
  )
}

export function BotMetricsStrip({
  metrics,
  spendUsd
}: {
  metrics: BotMetrics
  /** Null when usage isn't tracked on the bot's computer. */
  spendUsd: number | null
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const { runs, chats } = metrics
  return (
    <section aria-label={t('bots.metrics.title', 'Last 7 days')} className="space-y-1.5 px-2">
      <div className="text-2xs font-medium text-muted-foreground">
        {t('bots.metrics.title', 'Last 7 days')}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <Tile
          label={t('bots.metrics.runs', 'Runs')}
          value={String(runs.total)}
          detail={
            runs.failed > 0
              ? t('bots.metrics.failed', '{{count}} failed', { count: runs.failed })
              : undefined
          }
          warn={runs.failed > 0}
        />
        <Tile label={t('bots.metrics.chats', 'Active chats')} value={String(chats)} />
        <Tile
          label={t('bots.metrics.spend', 'Spend')}
          value={spendUsd === null ? '—' : formatCost(spendUsd, intlLocale)}
          detail={spendUsd === null ? t('bots.metrics.untracked', 'Not tracked') : undefined}
        />
      </div>
    </section>
  )
}

/** The strip for a bot's owner, once its host answered; nothing for a teammate or an older host. */
export function BotHomeMetrics({
  bot,
  shown
}: {
  bot: Bot
  shown: boolean
}): React.JSX.Element | null {
  const metrics = useBotMetrics(bot, shown)
  const usage = useBotUsage(bot, shown)
  if (!shown || !metrics) {
    return null
  }
  const tracked = usage !== null && (usage.tracking.claude || usage.tracking.codex)
  const week = usage?.periods['7d']
  return (
    <BotMetricsStrip
      metrics={metrics}
      spendUsd={tracked && week ? addBotUsage(week.home, week.workers).costUsd : null}
    />
  )
}
