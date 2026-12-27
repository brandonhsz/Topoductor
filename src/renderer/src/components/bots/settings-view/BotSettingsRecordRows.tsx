// The settings root's rows for what Topo records about a bot: its spend and its saved versions.
import { ChartColumn, History } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { botUsageRowValue } from '../../settings/bots/BotUsageSection'
import { useBotUsage } from '../use-bot-usage'
import type { BotSettingsPage } from '../../../lib/bots/settings/bot-settings-place'
import { SettingsInsetRow } from './BotSettingsRows'

export function BotSettingsRecordRows({
  bot,
  open
}: {
  bot: Bot
  open: (page: BotSettingsPage) => void
}): React.JSX.Element {
  const t = useTranslate()
  const usageValue = botUsageRowValue(useBotUsage(bot))
  return (
    <>
      <SettingsInsetRow
        icon={<ChartColumn />}
        title={t('settings.bots.usage.title', 'Usage')}
        value={usageValue ?? undefined}
        page="usage"
        onOpen={() => open('usage')}
      />
      <SettingsInsetRow
        icon={<History />}
        title={t('settings.bots.versions.title', 'Versions')}
        page="versions"
        onOpen={() => open('versions')}
      />
    </>
  )
}
