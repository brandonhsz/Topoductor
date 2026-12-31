import { useBotUsage } from '@/components/bots/use-bot-usage'
import { formatCost, formatTokens } from '@/components/stats/usage-formatters'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { getIntlLocale } from '@/i18n/i18n'
import type { Bot } from '../../../../../shared/bot-types'
import {
  addBotUsage,
  BOT_USAGE_RANGES,
  type BotUsageRange,
  type BotUsageTotals
} from '../../../../../shared/bots/bot-usage'
import { SettingsRow, SettingsSubsectionHeader } from '../form-controls/SettingsFormControls'

function costText(totals: BotUsageTotals): string {
  return `${totals.costPartial ? '≥ ' : ''}${formatCost(totals.costUsd, getIntlLocale())}`
}

function rangeLabel(range: BotUsageRange, t: Translate): string {
  return range === '7d'
    ? t('settings.bots.usage.last7', 'Last 7 days')
    : t('settings.bots.usage.last30', 'Last 30 days')
}

/** The cost of the last 7 days, for the settings root's row; null until known or when untracked. */
export function botUsageRowValue(usage: ReturnType<typeof useBotUsage>): string | null {
  if (!usage || (!usage.tracking.claude && !usage.tracking.codex)) {
    return null
  }
  const week = usage.periods['7d']
  return formatCost(addBotUsage(week.home, week.workers).costUsd, getIntlLocale())
}

/** Settings › Bots › Usage: what the bot and its workers spent, from this computer's usage logs. */
export function BotUsageSection({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const usage = useBotUsage(bot)
  const tracked = usage !== null && (usage.tracking.claude || usage.tracking.codex)
  return (
    <section className="space-y-4">
      <SettingsSubsectionHeader
        title={t('settings.bots.usage.title', 'Usage')}
        description={t(
          'settings.bots.usage.description',
          'What {{name}} and its workers spent, estimated at API prices. Your plan may bill differently.',
          { name: bot.name }
        )}
      />
      {usage === null ? (
        <p className="text-xs text-muted-foreground">
          {t('settings.bots.usage.loading', 'Reading usage…')}
        </p>
      ) : !tracked ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.bots.usage.trackingOff',
            'Usage tracking is off on this computer. Turn it on in Usage to see what this bot spends.'
          )}
        </p>
      ) : (
        BOT_USAGE_RANGES.map((range) => {
          const period = usage.periods[range]
          return (
            <SettingsRow
              key={range}
              label={rangeLabel(range, t)}
              description={t(
                'settings.bots.usage.detail',
                '{{tokens}} tokens. Its own chats and runs: {{home}}. Workers: {{workers}}.',
                {
                  tokens: formatTokens(period.home.tokens + period.workers.tokens),
                  home: costText(period.home),
                  workers: costText(period.workers)
                }
              )}
              control={
                <span className="text-sm font-medium tabular-nums">
                  {costText(addBotUsage(period.home, period.workers))}
                </span>
              }
            />
          )
        })
      )}
    </section>
  )
}
